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
import { MD_MANUAL } from '../../sources/state-local-rosters/md.ts';
import { illinoisOfficials } from '../../sources/state-local-rosters/il-comptroller.ts';
import { NC_NCARD_REGISTERS } from '../../sources/state-local-rosters/nc-ncard-registers.ts';
import { TX_DALLAS_DEMOCRATIC_CHAIRS } from '../../sources/state-local-rosters/tx-party-batch5.ts';
import { TX_OCA_ATTORNEYS } from '../../sources/state-local-rosters/tx-oca-attorneys.ts';
import {
  directoryHolderOf,
  directoryRole,
  directoryUnit,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../s09-local.ts';
import { bodyOfficeOf, officeSeatLabel, placeMember } from './bodies.ts';
import type { BodyOffice } from './bodies.ts';
import type { DirectoryOfficeRecord } from './directory-match.ts';
import {
  actionableDirectoryTelemetry,
  aliasLearnerSplit,
  canonicalRowOfficerFamily,
  classifyDirectoryRole,
  ctOneSeatTrustRank,
  shouldHoldCtRegisterOneSeatRow,
  directoryPlaceKey,
  effectiveDirectorySeat,
  isNumberedPrecinctBatch,
  isPartyChairTitle,
  isTownSupervisorTitle,
  learnPrecinctPlaceAliases,
  matchCanonicalRowOfficer,
  matchCombinedClerkTreasurerOffices,
  matchCountySeatOffice,
  matchCanonicalRowOfficers,
  matchDirectoryUnit,
  matchMayorWithoutSeparateOffice,
  matchPartyOffice,
  matchesCombinedPartyOfficeTitle,
  normalizeExactTitle,
  normalizePartyTitle,
  schoolDistrictFallbackKey,
  schoolDistrictKey,
  schoolDistrictMunicipalSuffixKey,
  townshipBodyOfficeTypes,
  unsizedMultiSeatOfficerLimit,
} from './directory-match.ts';
import type { DirectoryUnitRef } from './directory-match.ts';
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

  it('enforces county boundaries when a row carries county and fails closed on missing towns', () => {
    const units: readonly DirectoryUnitRef[] = [
      { source_key: 'census:260001', kind: 'county', name: 'Allegan County', state: 'MI' },
      { source_key: 'census:260002', kind: 'county', name: 'Barry County', state: 'MI' },
      {
        source_key: 'census:260101',
        kind: 'township',
        name: 'Salem township',
        state: 'MI',
        parent_key: 'census:260001',
      },
      {
        source_key: 'census:260102',
        kind: 'township',
        name: 'Salem township',
        state: 'MI',
        parent_key: 'census:260002',
      },
      {
        source_key: 'census:260201',
        kind: 'township',
        name: 'Orangeville township',
        state: 'MI',
        parent_key: 'census:260002',
      },
      {
        source_key: 'census:260301',
        kind: 'city',
        name: 'Saugatuck city',
        state: 'MI',
        county: 'Allegan County',
      },
      {
        source_key: 'census:260401',
        kind: 'township',
        name: 'Unlinked township',
        state: 'MI',
      },
    ];

    // Missing town in Allegan County must NEVER fall back to same-named town in Barry County.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Orangeville', unit_kind: 'township', county: 'Allegan County' },
        units,
      ),
    ).toBeNull();
    expect(
      matchDirectoryUnit(
        { unit_name: 'Orangeville Township', unit_kind: 'township', unit_county: 'Allegan' },
        units,
      ),
    ).toBeNull();
    // Same-named town in a different county resolves cleanly when its own county matches.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Orangeville', unit_kind: 'township', county: 'Barry County' },
        units,
      ),
    ).toBe('census:260201');
    // Ambiguous statewide township resolves uniquely with matching county (full or short county name).
    expect(
      matchDirectoryUnit(
        { unit_name: 'Salem', unit_kind: 'township', county: 'Allegan County' },
        units,
      ),
    ).toBe('census:260101');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Salem', unit_kind: 'township', unit_county: 'Barry' },
        units,
      ),
    ).toBe('census:260102');
    // Direct county metadata resolves in the same county or an adjacent neighbor county,
    // and fails closed for a non-adjacent county.
    expect(
      matchDirectoryUnit({ unit_name: 'Saugatuck', unit_kind: 'city', county: 'Allegan' }, units),
    ).toBe('census:260301');
    expect(
      matchDirectoryUnit({ unit_name: 'Saugatuck', unit_kind: 'city', county: 'Barry' }, units),
    ).toBe('census:260301');
    expect(
      matchDirectoryUnit({ unit_name: 'Saugatuck', unit_kind: 'city', county: 'Marquette' }, units),
    ).toBeNull();
    // Unit without county/parent_key fails closed when the row specifies a county.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Unlinked', unit_kind: 'township', county: 'Allegan County' },
        units,
      ),
    ).toBeNull();
    // Rows without a county still require a unique statewide match.
    expect(matchDirectoryUnit({ unit_name: 'Orangeville', unit_kind: 'township' }, units)).toBe(
      'census:260201',
    );
    expect(matchDirectoryUnit({ unit_name: 'Salem', unit_kind: 'township' }, units)).toBeNull();
  });

  it('normalizes school districts and special districts while refusing ambiguous stems', () => {
    expect(schoolDistrictKey('Seattle SD 001')).toBe('seattle school district 1');
    expect(schoolDistrictKey('De Kalb CUSD No. 428')).toBe(
      'dekalb community unit school district 428',
    );
    expect(schoolDistrictKey('Weld County RE-01J')).toBe('weld county re1j');
    expect(schoolDistrictKey('Jackson R-II School District')).toBe('jackson r2 school district');
    expect(schoolDistrictKey('Jackson R-2 School District')).toBe('jackson r2 school district');
    expect(schoolDistrictKey('Cole Co. R-1 School District')).toBe(
      'cole county r1 school district',
    );
    expect(schoolDistrictKey('Cole County R-I School District')).toBe(
      'cole county r1 school district',
    );
    expect(schoolDistrictKey('Osborn R-O School District')).toBe('osborn r0 school district');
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
      {
        source_key: 'census:410501',
        kind: 'special_district' as const,
        name: 'Fort Rock Silver Lake Soil and Water Conservation District',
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
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Ft. Rock/Silver Lake Soil and Water Conservation District',
          unit_kind: 'special_district',
        },
        specialUnits,
      ),
    ).toBe('census:410501');

    // Statewide prosecutor/judicial directories using unit_kind: null resolve to state units
    // when no local county/city/township unit matches.
    const stateUnits = [
      { source_key: 'state:GA', kind: 'state' as const, name: 'Georgia' },
      { source_key: 'state:WY', kind: 'state' as const, name: 'Wyoming' },
      { source_key: 'census:560001', kind: 'city' as const, name: 'Wyoming city' },
    ];
    expect(matchDirectoryUnit({ unit_name: 'Georgia', unit_kind: null }, stateUnits)).toBe(
      'state:GA',
    );
    expect(matchDirectoryUnit({ unit_name: 'Wyoming', unit_kind: null }, stateUnits)).toBe(
      'census:560001',
    );
    expect(matchDirectoryUnit({ unit_name: 'Georgia County', unit_kind: null }, stateUnits)).toBe(
      null,
    );

    // Dotless municipal/township abbreviations normalize identically to full words.
    expect(normalizeExactTitle('Lake County Party Central Committee, CONCORD TWP A')).toBe(
      normalizeExactTitle('Lake County Party Central Committee, Concord Township A'),
    );
    expect(normalizeExactTitle('Lake County Party Central Committee, WAITE HILL VLG AA')).toBe(
      normalizeExactTitle('Lake County Party Central Committee, Waite Hill Village AA'),
    );
    expect(normalizeExactTitle('Lake County Party Central Committee, FAIRPORT HBR AA')).toBe(
      normalizeExactTitle('Lake County Party Central Committee, Fairport Harbor AA'),
    );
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

    // Unsized precinct row officers (e.g. Texas Constable) preserve their precinct seat label;
    // Illinois Coroner, Illinois Circuit Clerk, and Louisiana Chief of Police / Marshal match cleanly.
    const expandedOffices: BodyOffice[] = [
      {
        slug: 'tx-travis-constable',
        jurisdictionKey: 'county:48453',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
      {
        slug: 'il-dekalb-coroner',
        jurisdictionKey: 'county:17037',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
      {
        slug: 'il-dekalb-circuit-clerk',
        jurisdictionKey: 'county:17037',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
      {
        slug: 'la-central-police-chief',
        jurisdictionKey: 'census:2213965',
        officeTypeId: 'city-officer',
        seats: 1,
        label: null,
      },
    ];
    const expandedRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'tx-travis-constable',
        { title: 'Travis County Constable', placeholder: false, seat_count_known: false },
      ],
      ['il-dekalb-coroner', { title: 'DeKalb County Coroner', placeholder: false }],
      [
        'il-dekalb-circuit-clerk',
        { title: 'DeKalb County Clerk of the Circuit Court', placeholder: false },
      ],
      ['la-central-police-chief', { title: 'Central city Chief of Police', placeholder: false }],
    ]);
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Constable',
        seat: 'Precinct 3',
        unitName: 'Travis County',
        unitOffices: expandedOffices,
        records: expandedRecords,
      }),
    ).toEqual({ slug: 'tx-travis-constable', seat: 'Precinct 3' });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Coroner',
        seat: null,
        unitName: 'DeKalb County',
        unitOffices: expandedOffices,
        records: expandedRecords,
      }),
    ).toEqual({ slug: 'il-dekalb-coroner', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Circuit Clerk',
        seat: null,
        unitName: 'DeKalb County',
        unitOffices: expandedOffices,
        records: expandedRecords,
      }),
    ).toEqual({ slug: 'il-dekalb-circuit-clerk', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Marshal',
        seat: null,
        unitName: 'Central city',
        unitOffices: expandedOffices,
        records: expandedRecords,
      }),
    ).toEqual({ slug: 'la-central-police-chief', seat: null });
  });

  it('matches Connecticut multi-seat Board of Assessment Appeals, Board of Finance, Constables, and Registrars without routing them to Selectmen', () => {
    const ctOffices: readonly BodyOffice[] = [
      {
        slug: 'ct-andover-selectmen',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-board',
        seats: 2,
        label: null,
      },
      {
        slug: 'ct-andover-baa',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        seats: 3,
        label: null,
      },
      {
        slug: 'ct-andover-bof',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        seats: 7,
        label: null,
      },
      {
        slug: 'ct-andover-constable',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        seats: 7,
        label: null,
      },
      {
        slug: 'ct-andover-registrar',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        seats: 2,
        label: null,
      },
    ];
    const ctRecords = new Map<string, DirectoryOfficeRecord>([
      ['ct-andover-selectmen', { title: 'Selectman, Andover town', placeholder: false }],
      [
        'ct-andover-baa',
        { title: 'Board of assessment appeals member, Andover town', placeholder: false },
      ],
      ['ct-andover-bof', { title: 'Board of finance member, Andover town', placeholder: false }],
      ['ct-andover-constable', { title: 'Constable, Andover town', placeholder: false }],
      ['ct-andover-registrar', { title: 'Registrar of voters, Andover town', placeholder: false }],
    ]);

    // Never route Board of Assessment Appeals onto the general governing board (Selectmen).
    expect(
      classifyDirectoryRole({
        office_title: 'Board of Assessment Appeals Member',
        body_name: 'Board of Assessment Appeals',
        role: null,
      }),
    ).toBeNull();

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Board of Assessment Appeals Member',
        seat: null,
        unitName: 'Andover town',
        unitOffices: ctOffices,
        records: ctRecords,
      }),
    ).toEqual({ slug: 'ct-andover-baa', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Board of Finance Member',
        seat: null,
        unitName: 'Andover town',
        unitOffices: ctOffices,
        records: ctRecords,
      }),
    ).toEqual({ slug: 'ct-andover-bof', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Constable',
        seat: null,
        unitName: 'Andover town',
        unitOffices: ctOffices,
        records: ctRecords,
      }),
    ).toEqual({ slug: 'ct-andover-constable', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Registrar of Voters',
        seat: null,
        unitName: 'Andover town',
        unitOffices: ctOffices,
        records: ctRecords,
      }),
    ).toEqual({ slug: 'ct-andover-registrar', seat: null });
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
      held: 0,
      waitingForFirstDay: 0,
      canonicalRowPlaced: 3,
      unmatchedHolders: 0,
      matchRate: 1,
      partyPrinted: 0,
      partyKept: 0,
      dropReasons: { unit_unmatched: 1 },
      lossesByReasonAndTitle: [{ reason: 'unit_unmatched', title: 'Sheriff', count: 1 }],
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
      held: 0,
      waitingForFirstDay: 0,
      canonicalRowPlaced: 0,
      unmatchedHolders: 1,
      matchRate: 0.5,
      partyPrinted: 0,
      partyKept: 0,
      dropReasons: { seat_unknown: 1 },
      lossesByReasonAndTitle: [{ reason: 'seat_unknown', title: 'School Director', count: 1 }],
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

  it('resolves party units, county-labeled seats, MD boards/town commissions, RI school departments, WA hospitals/schools, NC NCARD boards, and FL consolidated Duval County', () => {
    // 1. Party-unit matching with County vs City disambiguation and zero false matches on non-party rows.
    const partyUnits = [
      {
        source_key: 'party:NJ:34039:democratic',
        kind: 'party' as const,
        name: 'Union County Democratic Party',
        state: 'NJ',
      },
      {
        source_key: 'party:MI:26125:republican',
        kind: 'party' as const,
        name: 'Oakland County Republican Party',
        state: 'MI',
      },
      {
        source_key: 'party:MD:24005:democratic',
        kind: 'party' as const,
        name: 'Baltimore County Democratic Party',
        state: 'MD',
      },
      {
        source_key: 'party:MD:24510:democratic',
        kind: 'party' as const,
        name: 'Baltimore city Democratic Party',
        state: 'MD',
      },
      {
        source_key: 'party:MD:24031:democratic',
        kind: 'party' as const,
        name: 'Montgomery County Democratic Party',
        state: 'MD',
      },
      { source_key: 'census:340039', kind: 'county' as const, name: 'Union County', state: 'NJ' },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Union County Democratic Party', unit_kind: null },
        partyUnits,
      ),
    ).toBe('party:NJ:34039:democratic');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Oakland County Republican Committee', unit_kind: null },
        partyUnits,
      ),
    ).toBe('party:MI:26125:republican');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Montgomery County Democratic Central Committee', unit_kind: null },
        partyUnits,
      ),
    ).toBe('party:MD:24031:democratic');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Baltimore City Democratic Central Committee', unit_kind: null },
        partyUnits,
      ),
    ).toBe('party:MD:24510:democratic');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Baltimore County Democratic Central Committee', unit_kind: null },
        partyUnits,
      ),
    ).toBe('party:MD:24005:democratic');
    // Ambiguous bare Baltimore Democratic Party refuses to guess.
    expect(
      matchDirectoryUnit({ unit_name: 'Baltimore Democratic Party', unit_kind: null }, partyUnits),
    ).toBeNull();
    // Non-party row never resolves to a party unit.
    expect(matchDirectoryUnit({ unit_name: 'Union County', unit_kind: null }, partyUnits)).toBe(
      'census:340039',
    );

    // 2. School departments (RI), historical abbreviations (WA), parenthetical disambiguators (WA), and WA/NC special districts.
    const schoolAndSpecialUnits = [
      {
        source_key: 'census:440101',
        kind: 'school_district' as const,
        name: 'Johnston School District',
        state: 'RI',
      },
      {
        source_key: 'census:530201',
        kind: 'school_district' as const,
        name: 'Steilacoom Historical School District 1',
        state: 'WA',
      },
      {
        source_key: 'census:530202',
        kind: 'school_district' as const,
        name: 'East Valley School District (Spokane)',
        state: 'WA',
      },
      {
        source_key: 'census:530203',
        kind: 'school_district' as const,
        name: 'East Valley School District (Yakima)',
        state: 'WA',
      },
      {
        source_key: 'census:530301',
        kind: 'special_district' as const,
        name: 'Prosser Public Hospital District',
        state: 'WA',
      },
      {
        source_key: 'census:530302',
        kind: 'special_district' as const,
        name: 'Kennewick Public Hospital District 1',
        state: 'WA',
      },
      {
        source_key: 'census:530303',
        kind: 'special_district' as const,
        name: 'Mason County Public Hospital District 1',
        state: 'WA',
      },
      {
        source_key: 'census:530304',
        kind: 'special_district' as const,
        name: 'Mason County Public Hospital District 2',
        state: 'WA',
      },
      {
        source_key: 'census:370401',
        kind: 'special_district' as const,
        name: 'Alamance Soil Water Cons Dist',
        state: 'NC',
      },
      {
        source_key: 'census:120501',
        kind: 'city' as const,
        name: 'Jacksonville city',
        state: 'FL',
      },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Johnston School Department', unit_kind: 'school_district' },
        schoolAndSpecialUnits,
      ),
    ).toBe('census:440101');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Steilacoom Hist. School District', unit_kind: 'school_district' },
        schoolAndSpecialUnits,
      ),
    ).toBe('census:530201');
    expect(
      matchDirectoryUnit(
        { unit_name: 'East Valley (Spokane) School District', unit_kind: 'school_district' },
        schoolAndSpecialUnits,
      ),
    ).toBe('census:530202');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Prosser Hosp Dist 1', unit_kind: 'special_district' },
        schoolAndSpecialUnits,
      ),
    ).toBe('census:530301');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Kennewick Hosp Dist', unit_kind: 'special_district' },
        schoolAndSpecialUnits,
      ),
    ).toBe('census:530302');
    // Ambiguous numbered hospital districts refuse to guess.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Mason County Hosp Dist', unit_kind: 'special_district' },
        schoolAndSpecialUnits,
      ),
    ).toBeNull();
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Alamance Soil and Water Conservation District',
          unit_kind: 'special_district',
        },
        schoolAndSpecialUnits,
      ),
    ).toBe('census:370401');
    // Consolidated Duval County -> Jacksonville city in FL.
    expect(
      matchDirectoryUnit({ unit_name: 'Duval County', unit_kind: 'county' }, schoolAndSpecialUnits),
    ).toBe('census:120501');

    // 3. Role-word seat sanitization and role-to-seat extraction.
    expect(
      effectiveDirectorySeat({
        seat: 'City Councilor',
        role: null,
        office_title: 'City Councilor',
        body_name: 'City Council',
      }),
    ).toBeNull();
    expect(
      effectiveDirectorySeat({
        seat: 'Supervisor',
        role: null,
        office_title: 'Supervisor',
        body_name: 'Board of Supervisors',
      }),
    ).toBeNull();
    expect(
      effectiveDirectorySeat({
        seat: 'COUNTY COUNCIL',
        role: 'Councilmanic Dist. 2',
        office_title: 'COUNTY COUNCIL',
        body_name: 'COUNTY COUNCIL',
      }),
    ).toBe('Councilmanic Dist. 2');
    expect(
      effectiveDirectorySeat({
        seat: 'Appling County',
        role: null,
        office_title: 'Supervisor, Appling County',
        body_name: 'Board of Supervisors',
      }),
    ).toBe('Appling County');

    // 4. TOWN COMMISSION classifies as governing-body member.
    expect(
      classifyDirectoryRole({
        office_title: 'TOWN COMMISSION',
        body_name: 'TOWN COMMISSION',
        role: null,
      }),
    ).toBe('member');

    // 5. End-to-end placeDirectoryRows across party committees, MD Board of Education (excluding
    // community colleges), NC NCARD (Register + Commissioners), GA SWCD county seats, and FL
    // consolidated Duval County / Jacksonville (District 1 + At-Large Group 1 without collision).
    const ncWakeParty = rowJurisdiction('party:NC:37183:democratic', {
      state: 'NC',
      kind: 'party',
      name: 'Wake County Democratic Party',
    });
    const ilCookParty = rowJurisdiction('party:IL:17031:democratic', {
      state: 'IL',
      kind: 'party',
      name: 'Cook County Democratic Party',
    });
    const mdCounty = rowJurisdiction('census:240031', {
      state: 'MD',
      kind: 'county',
      name: 'Montgomery County',
    });
    const mdSchool = rowJurisdiction('census:240131', {
      state: 'MD',
      kind: 'school_district',
      name: 'Montgomery County Schools',
      parent_key: mdCounty.source_key,
    });
    const mdCollege = rowJurisdiction('census:240231', {
      state: 'MD',
      kind: 'school_district',
      name: 'Montgomery College',
      parent_key: mdCounty.source_key,
    });
    const mdTown = rowJurisdiction('census:240331', {
      state: 'MD',
      kind: 'city',
      name: 'La Plata town',
    });
    const ncDurham = rowJurisdiction('census:370063', {
      state: 'NC',
      kind: 'county',
      name: 'Durham County',
    });
    const gaAltamaha = rowJurisdiction('census:130901', {
      state: 'GA',
      kind: 'special_district',
      name: 'Altamaha Soil and Water Conservation District',
    });
    const gaCobb = rowJurisdiction('census:130902', {
      state: 'GA',
      kind: 'special_district',
      name: 'Cobb County Soil and Water Conservation District',
    });
    const flJax = rowJurisdiction('census:120310', {
      state: 'FL',
      kind: 'city',
      name: 'Jacksonville city',
    });

    const units: BJurisdiction[] = [
      ncWakeParty,
      ilCookParty,
      mdCounty,
      mdSchool,
      mdCollege,
      mdTown,
      ncDurham,
      gaAltamaha,
      gaCobb,
      flJax,
    ];
    const officeRows: BOffice[] = [
      rowOffice('nc-wake-dem-exec', {
        jurisdiction_key: ncWakeParty.source_key,
        office_type_id: 'party-committee',
        title: 'Wake County Democratic Party County Executive Committee',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('il-cook-dem-ward', {
        jurisdiction_key: ilCookParty.source_key,
        office_type_id: 'party-committee',
        title: 'Cook County Democratic Party Ward or Township Committeeperson',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('md-mont-school-d2', {
        jurisdiction_key: mdSchool.source_key,
        office_type_id: 'school-board',
        title: 'Montgomery County Schools Board of Education, District 2',
        district_key: 'parent_fallback:census:240131:district-2',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('md-laplata-commission', {
        jurisdiction_key: mdTown.source_key,
        office_type_id: 'city-council',
        title: 'La Plata town Town Commission',
        seats: 5,
        placeholder: false,
      }),
      rowOffice('nc-durham-rod', {
        jurisdiction_key: ncDurham.source_key,
        office_type_id: 'county-row-other',
        title: 'Durham County Register of Deeds',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('nc-durham-comm', {
        jurisdiction_key: ncDurham.source_key,
        office_type_id: 'county-commission',
        title: 'Durham County Board of Commissioners',
        seats: 5,
        placeholder: false,
      }),
      rowOffice('ga-altamaha-appling', {
        jurisdiction_key: gaAltamaha.source_key,
        office_type_id: 'soil-water-conservation-board',
        title: 'Altamaha Soil and Water Conservation District Supervisor, Appling County',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ga-altamaha-bacon', {
        jurisdiction_key: gaAltamaha.source_key,
        office_type_id: 'soil-water-conservation-board',
        title: 'Altamaha Soil and Water Conservation District Supervisor, Bacon County',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ga-cobb-swcd', {
        jurisdiction_key: gaCobb.source_key,
        office_type_id: 'soil-water-conservation-board',
        title: 'Cobb County Soil and Water Conservation District Supervisors',
        seats: 3,
        placeholder: false,
      }),
      rowOffice('fl-jax-d1', {
        jurisdiction_key: flJax.source_key,
        office_type_id: 'city-council',
        title: 'Jacksonville city City Council, District 1',
        district_key: 'parent_fallback:census:120310:district-1',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('fl-jax-at-large', {
        jurisdiction_key: flJax.source_key,
        office_type_id: 'city-council',
        title: 'Jacksonville city City Council, At-Large',
        seats: 5,
        placeholder: false,
      }),
    ];

    const records = new Map(officeRows.map((o) => [o.slug, o]));
    const bodyOffices = officeRows.map(bodyOfficeOf);

    // Verify matchPartyOffice guards IL County Party Chair from landing on Ward/Township office.
    expect(
      matchPartyOffice({
        officeTitle: 'County Party Chair',
        seat: 'Cook County',
        unitName: ilCookParty.name,
        unitOffices: bodyOffices.filter((o) => o.jurisdictionKey === ilCookParty.source_key),
        records,
      }),
    ).toEqual({ listed: 'no_office' });

    // Verify matchCountySeatOffice directly.
    expect(
      matchCountySeatOffice({
        seat: 'Appling County',
        unitName: gaAltamaha.name,
        bodyOffices: bodyOffices.filter((o) => o.jurisdictionKey === gaAltamaha.source_key),
        records,
      }),
    ).toEqual({ slug: 'ga-altamaha-appling', seat: 'Appling County' });

    const placed = placeDirectoryRows({
      units,
      offices: bodyOffices,
      records,
      outcomes: {
        'nc-democratic-county-chairs': 'ok',
        'il-democratic-county-chairs': 'ok',
        [MD_MANUAL.key]: 'ok',
        [NC_NCARD_REGISTERS.key]: 'ok',
        'ga-swcc-supervisors': 'ok',
        'fl-fac-commissioners': 'ok',
      },
      rows: [
        holderFrom({
          directory: 'nc-democratic-county-chairs',
          unit: {
            state: 'NC',
            name: 'Wake County Democratic Party',
            kind: null,
            county: 'Wake County',
          },
          officeTitle: 'County Chair',
          holder: syntheticHolder('Avery Wake', 'Avery', 'Wake'),
          party: 'democratic',
          sourceUrl: 'https://ncdp.example.org/county-parties',
          quote: 'Wake County Democratic Party — County Chair: Avery Wake',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'il-democratic-county-chairs',
          unit: {
            state: 'IL',
            name: 'Cook County Democratic Party',
            kind: null,
            county: 'Cook County',
          },
          officeTitle: 'County Party Chair',
          seat: 'Cook County',
          holder: syntheticHolder('Blake Cook', 'Blake', 'Cook'),
          party: 'democratic',
          sourceUrl: 'https://ildems.example.org/chairs',
          quote: 'Cook County Democratic Party — County Party Chair: Blake Cook',
          readOn: TODAY,
        }),
        holderFrom({
          directory: MD_MANUAL.key,
          unit: { state: 'MD', name: 'Montgomery', kind: 'county', county: null },
          officeTitle: 'BOARD OF EDUCATION',
          bodyName: 'BOARD OF EDUCATION',
          role: 'Councilmanic Dist. 2',
          holder: syntheticHolder('Casey Mont', 'Casey', 'Mont'),
          sourceUrl: 'https://msa.maryland.gov/msa/mdmanual/36loc/mo/html/moe.html',
          quote: 'Casey Mont, Councilmanic Dist. 2, 2028',
          readOn: TODAY,
        }),
        holderFrom({
          directory: MD_MANUAL.key,
          unit: { state: 'MD', name: 'La Plata', kind: 'municipality', county: 'Charles' },
          officeTitle: 'TOWN COMMISSION',
          bodyName: 'TOWN COMMISSION',
          holder: syntheticHolder('Jordan Plata', 'Jordan', 'Plata'),
          sourceUrl: 'https://msa.maryland.gov/msa/mdmanual/37mun/laplata/html/l.html',
          quote: 'Jordan Plata, 2028',
          readOn: TODAY,
        }),
        holderFrom({
          directory: NC_NCARD_REGISTERS.key,
          unit: { state: 'NC', name: 'Durham County', kind: 'county', county: null },
          officeTitle: 'Register of Deeds',
          holder: syntheticHolder('Morgan Deeds', 'Morgan', 'Deeds'),
          sourceUrl: 'https://www.ncard.us/find-your-register-of-deeds/durham-county/',
          quote: 'Durham County | Register of Deeds | Morgan Deeds',
          readOn: TODAY,
        }),
        holderFrom({
          directory: NC_NCARD_REGISTERS.key,
          unit: { state: 'NC', name: 'Durham County', kind: 'county', county: null },
          officeTitle: 'Board of Commissioners',
          bodyName: 'Board of Commissioners',
          holder: syntheticHolder('Riley Durham', 'Riley', 'Durham'),
          sourceUrl: 'https://www.ncard.us/find-your-register-of-deeds/durham-county/',
          quote: 'Durham County | County Commissioners | Commissioner Riley Durham',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ga-swcc-supervisors',
          unit: {
            state: 'GA',
            name: 'Altamaha Soil and Water Conservation District',
            kind: 'special_district',
            county: 'Appling County',
          },
          officeTitle: 'Supervisor, Appling County',
          bodyName: 'Board of Supervisors',
          seat: 'Appling County',
          holder: syntheticHolder('Quinn Appling', 'Quinn', 'Appling'),
          sourceUrl:
            'https://gaswcc.georgia.gov/soil-water-conservation-districts/who-are-my-swcd-supervisors',
          quote: 'Altamaha SWCD … Appling County … Quinn Appling',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ga-swcc-supervisors',
          unit: {
            state: 'GA',
            name: 'Cobb County Soil and Water Conservation District',
            kind: 'special_district',
            county: 'Cobb County',
          },
          officeTitle: 'Supervisor, Cobb County',
          bodyName: 'Board of Supervisors',
          seat: 'Cobb County',
          holder: syntheticHolder('Sam Cobb', 'Sam', 'Cobb'),
          sourceUrl:
            'https://gaswcc.georgia.gov/soil-water-conservation-districts/who-are-my-swcd-supervisors',
          quote: 'Cobb County SWCD … Cobb County … Sam Cobb',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'fl-fac-commissioners',
          unit: { state: 'FL', name: 'Duval County', kind: 'county', county: null },
          officeTitle: 'County Council',
          bodyName: 'County Council',
          seat: 'District 1',
          holder: syntheticHolder('Taylor Distone', 'Taylor', 'Distone'),
          sourceUrl:
            'https://www.fl-counties.com/wp-content/uploads/2026/02/County-Directory-Feb-24.pdf',
          quote: 'Duval County | County Council | District 1 | Taylor Distone',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'fl-fac-commissioners',
          unit: { state: 'FL', name: 'Duval County', kind: 'county', county: null },
          officeTitle: 'County Council',
          bodyName: 'County Council',
          seat: 'At-Large Group 1',
          holder: syntheticHolder('Jamie Atlarge', 'Jamie', 'Atlarge'),
          sourceUrl:
            'https://www.fl-counties.com/wp-content/uploads/2026/02/County-Directory-Feb-24.pdf',
          quote: 'Duval County | County Council | At-Large Group 1 | Jamie Atlarge',
          readOn: TODAY,
        }),
      ],
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(
      placed.holdings.map((h) => [h.officeKey, h.name, h.seatLabel, h.rosterParty ?? null]),
    ).toEqual([
      ['nc-wake-dem-exec', 'Avery Wake', null, 'democratic'],
      ['md-mont-school-d2', 'Casey Mont', 'Councilmanic Dist. 2', null],
      ['md-laplata-commission', 'Jordan Plata', null, null],
      ['nc-durham-rod', 'Morgan Deeds', null, null],
      ['nc-durham-comm', 'Riley Durham', null, null],
      ['ga-altamaha-appling', 'Quinn Appling', 'Appling County', null],
      ['ga-cobb-swcd', 'Sam Cobb', 'Cobb County', null],
      ['fl-jax-d1', 'Taylor Distone', 'District 1', null],
      ['fl-jax-at-large', 'Jamie Atlarge', 'At-Large Group 1', null],
    ]);
  });

  it('classifies compound Mayor & Council body headings as members and matches state-scoped consolidated units', () => {
    expect(
      classifyDirectoryRole({
        office_title: 'MAYOR & TOWN COUNCIL',
        body_name: 'MAYOR & TOWN COUNCIL',
        role: null,
      }),
    ).toBe('member');
    expect(
      classifyDirectoryRole({
        office_title: 'MAYOR & CITY COUNCIL',
        body_name: 'MAYOR & CITY COUNCIL',
        role: null,
      }),
    ).toBe('member');
    expect(
      classifyDirectoryRole({
        office_title: 'Mayor',
        body_name: 'MAYOR & TOWN COUNCIL',
        role: 'Mayor',
      }),
    ).toBe('mayor');

    const consolidatedUnits: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:183701',
        kind: 'city',
        name: 'City and County of Honolulu',
        state: 'HI',
      },
      {
        source_key: 'census:470001',
        kind: 'city',
        name: 'Nashville-Davidson metropolitan government',
        state: 'TN',
      },
      {
        source_key: 'census:470002',
        kind: 'city',
        name: 'Hartsville/Trousdale County',
        state: 'TN',
      },
      {
        source_key: 'census:470003',
        kind: 'city',
        name: 'Lynchburg, Moore County metropolitan government',
        state: 'TN',
      },
      { source_key: 'census:130001', kind: 'city', name: 'Macon-Bibb County', state: 'GA' },
      {
        source_key: 'census:130002',
        kind: 'city',
        name: 'Athens-Clarke County unified government',
        state: 'GA',
      },
      { source_key: 'census:130003', kind: 'city', name: 'Columbus city', state: 'GA' },
      {
        source_key: 'census:180001',
        kind: 'city',
        name: 'Indianapolis city (balance)',
        state: 'IN',
      },
      { source_key: 'census:200001', kind: 'city', name: 'Kansas City city', state: 'KS' },
      {
        source_key: 'census:210001',
        kind: 'city',
        name: 'Louisville/Jefferson County metro government',
        state: 'KY',
      },
      { source_key: 'census:220001', kind: 'city', name: 'Baton Rouge city', state: 'LA' },
      { source_key: 'census:220002', kind: 'city', name: 'Lafayette city', state: 'LA' },
      { source_key: 'census:220003', kind: 'city', name: 'Houma city', state: 'LA' },
      {
        source_key: 'census:300001',
        kind: 'city',
        name: 'Anaconda-Deer Lodge County',
        state: 'MT',
      },
      { source_key: 'census:300002', kind: 'city', name: 'Butte-Silver Bow', state: 'MT' },
    ];

    expect(
      matchDirectoryUnit({ unit_name: 'Honolulu', unit_kind: 'city' }, consolidatedUnits),
    ).toBe('census:183701');
    expect(
      matchDirectoryUnit({ unit_name: 'Davidson County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:470001');
    expect(
      matchDirectoryUnit({ unit_name: 'Nashville', unit_kind: 'municipality' }, consolidatedUnits),
    ).toBe('census:470001');
    expect(
      matchDirectoryUnit({ unit_name: 'Trousdale County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:470002');
    expect(
      matchDirectoryUnit({ unit_name: 'Hartsville', unit_kind: 'municipality' }, consolidatedUnits),
    ).toBe('census:470002');
    expect(
      matchDirectoryUnit({ unit_name: 'Moore County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:470003');
    expect(
      matchDirectoryUnit({ unit_name: 'Lynchburg', unit_kind: 'municipality' }, consolidatedUnits),
    ).toBe('census:470003');
    expect(
      matchDirectoryUnit({ unit_name: 'Bibb County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:130001');
    expect(
      matchDirectoryUnit({ unit_name: 'Clarke County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:130002');
    expect(
      matchDirectoryUnit({ unit_name: 'Muscogee County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:130003');
    expect(
      matchDirectoryUnit({ unit_name: 'Marion County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:180001');
    expect(
      matchDirectoryUnit({ unit_name: 'Wyandotte County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:200001');
    expect(
      matchDirectoryUnit({ unit_name: 'Jefferson County', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:210001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'East Baton Rouge Parish', unit_kind: 'county' },
        consolidatedUnits,
      ),
    ).toBe('census:220001');
    expect(
      matchDirectoryUnit({ unit_name: 'Lafayette Parish', unit_kind: 'county' }, consolidatedUnits),
    ).toBe('census:220002');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Terrebonne Parish', unit_kind: 'county' },
        consolidatedUnits,
      ),
    ).toBe('census:220003');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Deer Lodge County', unit_kind: 'county' },
        consolidatedUnits,
      ),
    ).toBe('census:300001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Silver Bow County', unit_kind: 'county' },
        consolidatedUnits,
      ),
    ).toBe('census:300002');
  });

  it('places fallback-exact governing bodies, DC SBOE/Council, Minneapolis/OKC city titles, and lettered DE school districts', () => {
    const nvCounty = rowJurisdiction('census:320001', {
      state: 'NV',
      kind: 'county',
      name: 'Elko County',
    });
    const caLongBeach = rowJurisdiction('census:060001', {
      state: 'CA',
      kind: 'city',
      name: 'Long Beach city',
    });
    const mnMinneapolis = rowJurisdiction('census:270001', {
      state: 'MN',
      kind: 'city',
      name: 'Minneapolis city',
    });
    const okOkc = rowJurisdiction('census:400001', {
      state: 'OK',
      kind: 'city',
      name: 'Oklahoma City city',
    });
    const dcState = rowJurisdiction('state:DC', {
      state: 'DC',
      kind: 'state',
      name: 'District of Columbia',
    });
    const dcCity = rowJurisdiction('census:124214', {
      state: 'DC',
      kind: 'city',
      name: 'Washington city',
    });
    const deSchool = rowJurisdiction('census:100001', {
      state: 'DE',
      kind: 'school_district',
      name: 'Brandywine School District',
    });

    const rawOffices: readonly BOffice[] = [
      rowOffice('nv-elko-commission', {
        jurisdiction_key: nvCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Elko County Board of County Commissioners',
        seats: 5,
        placeholder: false,
      }),
      rowOffice('nv-elko-sheriff', {
        jurisdiction_key: nvCounty.source_key,
        office_type_id: 'sheriff',
        title: 'Elko County Sheriff',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ca-lb-dist-1', {
        jurisdiction_key: caLongBeach.source_key,
        office_type_id: 'city-council',
        title: 'Long Beach City Council Member, District 1',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ca-lb-attorney', {
        jurisdiction_key: caLongBeach.source_key,
        office_type_id: 'city-officer',
        title: 'Long Beach City Attorney',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('mn-mpls-ward-1', {
        jurisdiction_key: mnMinneapolis.source_key,
        office_type_id: 'city-council',
        title: 'Minneapolis city Council Member, Ward 1',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ok-okc-ward-2', {
        jurisdiction_key: okOkc.source_key,
        office_type_id: 'city-council',
        title: 'Oklahoma City city Council, Ward 2',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('dc-sboe-ward-3', {
        jurisdiction_key: dcCity.source_key,
        office_type_id: 'state-education-board',
        title: 'State Board of Education, Ward 3',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('dc-sboe-at-large', {
        jurisdiction_key: dcState.source_key,
        office_type_id: 'state-education-board',
        title: 'State Board of Education, At-large Member',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('dc-council-chair', {
        jurisdiction_key: dcState.source_key,
        office_type_id: 'state-senate',
        title: 'Chairman of the Council of the District of Columbia',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('dc-council-at-large', {
        jurisdiction_key: dcState.source_key,
        office_type_id: 'state-senate',
        title: 'At-large Member of the Council of the District of Columbia',
        seats: 4,
        placeholder: false,
      }),
      rowOffice('dc-council-ward-4', {
        jurisdiction_key: dcState.source_key,
        office_type_id: 'state-house',
        title: 'Council member, Ward 4',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('de-brandywine-board', {
        jurisdiction_key: deSchool.source_key,
        office_type_id: 'school-board',
        title: 'Brandywine School District Board of Education',
        seats: 7,
        placeholder: false,
      }),
    ];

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
      units: [nvCounty, caLongBeach, mnMinneapolis, okOkc, dcState, dcCity, deSchool],
      offices: rawOffices.map(bodyOfficeOf),
      records,
      outcomes: {
        'nv-naco-officials': 'ok',
        'ca-longbeach-council': 'ok',
        'mn-minneapolis-council': 'ok',
        'ok-okc-council': 'ok',
        'dc-sboe-members': 'ok',
        'dc-council-members': 'ok',
        'de-school-boards': 'ok',
      },
      rows: [
        holderFrom({
          directory: 'nv-naco-officials',
          unit: { state: 'NV', name: 'Elko County', kind: 'county', county: null },
          officeTitle: 'Board of County Commissioners',
          bodyName: 'Board of County Commissioners',
          holder: syntheticHolder('Alex Elko', 'Alex', 'Elko'),
          sourceUrl: 'https://nvnaco.example.org/dir.pdf',
          quote: 'Elko County | Commissioner | Alex Elko',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'nv-naco-officials',
          unit: { state: 'NV', name: 'Elko County', kind: 'county', county: null },
          officeTitle: 'Sheriff',
          holder: syntheticHolder('Jordan Elko', 'Jordan', 'Elko'),
          sourceUrl: 'https://nvnaco.example.org/dir.pdf',
          quote: 'Elko County | Sheriff | Jordan Elko',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ca-longbeach-council',
          unit: { state: 'CA', name: 'Long Beach', kind: 'city', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'District 1',
          holder: syntheticHolder('Morgan Beach', 'Morgan', 'Beach'),
          sourceUrl: 'https://longbeach.example.gov/officials',
          quote: '1st District | Morgan Beach',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ca-longbeach-council',
          unit: { state: 'CA', name: 'Long Beach', kind: 'city', county: null },
          officeTitle: 'City Attorney',
          holder: syntheticHolder('Taylor Beach', 'Taylor', 'Beach'),
          sourceUrl: 'https://longbeach.example.gov/officials',
          quote: 'City Attorney | Taylor Beach',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'mn-minneapolis-council',
          unit: { state: 'MN', name: 'Minneapolis', kind: 'city', county: null },
          officeTitle: 'Council Member',
          bodyName: 'City Council',
          seat: 'Ward 1',
          holder: syntheticHolder('Casey North', 'Casey', 'North'),
          sourceUrl: 'https://minneapolis.example.gov/council',
          quote: 'Ward 1 | Casey North',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ok-okc-council',
          unit: { state: 'OK', name: 'Oklahoma City', kind: 'city', county: null },
          officeTitle: 'City Council',
          bodyName: 'City Council',
          seat: 'Ward 2',
          holder: syntheticHolder('Riley Plains', 'Riley', 'Plains'),
          sourceUrl: 'https://okc.example.gov/council',
          quote: 'Ward 2 | Riley Plains',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'dc-sboe-members',
          unit: {
            state: 'DC',
            name: 'District of Columbia',
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'State Board of Education Member',
          bodyName: 'District of Columbia State Board of Education',
          seat: 'Ward 3',
          holder: syntheticHolder('Quinn Ward', 'Quinn', 'Ward'),
          sourceUrl: 'https://sboe.dc.example.gov/bios',
          quote: 'Quinn Ward | Ward 3',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'dc-sboe-members',
          unit: {
            state: 'DC',
            name: 'District of Columbia',
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'State Board of Education Member',
          bodyName: 'District of Columbia State Board of Education',
          seat: 'At-Large',
          holder: syntheticHolder('Avery District', 'Avery', 'District'),
          sourceUrl: 'https://sboe.dc.example.gov/bios',
          quote: 'Avery District | At-Large',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'dc-council-members',
          unit: { state: 'DC', name: 'District of Columbia', kind: 'municipality', county: null },
          officeTitle: 'Chairman',
          bodyName: 'Council of the District of Columbia',
          seat: 'At-Large',
          holder: syntheticHolder('Sam Chair', 'Sam', 'Chair'),
          sourceUrl: 'https://dccouncil.example.gov/members',
          quote: 'Chairman Sam Chair',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'dc-council-members',
          unit: { state: 'DC', name: 'District of Columbia', kind: 'municipality', county: null },
          officeTitle: 'Councilmember',
          bodyName: 'Council of the District of Columbia',
          seat: 'At-Large',
          holder: syntheticHolder('Pat Large', 'Pat', 'Large'),
          sourceUrl: 'https://dccouncil.example.gov/members',
          quote: 'At-Large Councilmember Pat Large',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'dc-council-members',
          unit: { state: 'DC', name: 'District of Columbia', kind: 'municipality', county: null },
          officeTitle: 'Councilmember',
          bodyName: 'Council of the District of Columbia',
          seat: 'Ward 4',
          holder: syntheticHolder('Jamie Four', 'Jamie', 'Four'),
          sourceUrl: 'https://dccouncil.example.gov/members',
          quote: 'Ward 4 Councilmember Jamie Four',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'de-school-boards',
          unit: {
            state: 'DE',
            name: 'Brandywine School District',
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: 'District G',
          holder: syntheticHolder('Drew Brandywine', 'Drew', 'Brandywine'),
          sourceUrl: 'https://data.delaware.example.gov/gg3c-fpf3.json',
          quote: 'Brandywine School District | District G | Drew Brandywine',
          readOn: TODAY,
        }),
        // Out-of-range lettered district (`District H` > 7 seats) must still fail closed.
        holderFrom({
          directory: 'de-school-boards',
          unit: {
            state: 'DE',
            name: 'Brandywine School District',
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: 'District H',
          holder: syntheticHolder('Robin Overbound', 'Robin', 'Overbound'),
          sourceUrl: 'https://data.delaware.example.gov/gg3c-fpf3.json',
          quote: 'Brandywine School District | District H | Robin Overbound',
          readOn: TODAY,
        }),
      ],
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      ['nv-elko-commission', 'Alex Elko', null],
      ['nv-elko-sheriff', 'Jordan Elko', null],
      ['ca-lb-dist-1', 'Morgan Beach', 'District 1'],
      ['ca-lb-attorney', 'Taylor Beach', null],
      ['mn-mpls-ward-1', 'Casey North', 'Ward 1'],
      ['ok-okc-ward-2', 'Riley Plains', 'Ward 2'],
      ['dc-sboe-ward-3', 'Quinn Ward', 'Ward 3'],
      ['dc-sboe-at-large', 'Avery District', 'At Large'],
      ['dc-council-chair', 'Sam Chair', 'At-Large'],
      ['dc-council-at-large', 'Pat Large', 'At-Large'],
      ['dc-council-ward-4', 'Jamie Four', 'Ward 4'],
      ['de-brandywine-board', 'Drew Brandywine', 'District G'],
    ]);
    expect(placed.counts['seat_unknown']).toBe(1);
  });

  it('matches real PA, NJ, and MO party precinct/committee titles with municipal-class isolation and holds 2020 VTD matches', () => {
    const paBeaverDem = rowJurisdiction('party:PA:42007:democratic', {
      state: 'PA',
      kind: 'party',
      name: 'Beaver County Democratic Party',
    });
    const paBucksDem = rowJurisdiction('party:PA:42017:democratic', {
      state: 'PA',
      kind: 'party',
      name: 'Bucks County Democratic Party',
    });
    const paLycomingRep = rowJurisdiction('party:PA:42081:republican', {
      state: 'PA',
      kind: 'party',
      name: 'Lycoming County Republican Party',
    });
    const njSussexDem = rowJurisdiction('party:NJ:34037:democratic', {
      state: 'NJ',
      kind: 'party',
      name: 'Sussex County Democratic Party',
    });
    const moGreeneDem = rowJurisdiction('party:MO:29077:democratic', {
      state: 'MO',
      kind: 'party',
      name: 'Greene County Democratic Party',
    });
    const orMultnomahDem = rowJurisdiction('party:OR:41051:democratic', {
      state: 'OR',
      kind: 'party',
      name: 'Multnomah County Democratic Party',
    });

    // Real 2020 Census VTD names for Beaver, Bucks, Lycoming (PA), Sussex (NJ), county_approx (MO),
    // and real 2026 official Multnomah County (OR) precinct boundary.
    const rawOffices: readonly BOffice[] = [
      rowOffice('pa-beaver-dem-county', {
        jurisdiction_key: paBeaverDem.source_key,
        district_key: `county_approx:${paBeaverDem.source_key}`,
        office_type_id: 'party-precinct-committee',
        title: 'Beaver County Democratic Party County Committee Member',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-beaver-dem-rochester-d1', {
        jurisdiction_key: paBeaverDem.source_key,
        district_key: 'tiger:vtd:42007001430',
        office_type_id: 'party-precinct-committee',
        title:
          'Beaver County Democratic Party County Committee Member, Precinct ROCHESTER DISTRICT 01',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-beaver-dem-rochester-d2', {
        jurisdiction_key: paBeaverDem.source_key,
        district_key: 'tiger:vtd:42007001445',
        office_type_id: 'party-precinct-committee',
        title:
          'Beaver County Democratic Party County Committee Member, Precinct ROCHESTER DISTRICT 02',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-beaver-dem-rochester-w1', {
        jurisdiction_key: paBeaverDem.source_key,
        district_key: 'tiger:vtd:42007001460',
        office_type_id: 'party-precinct-committee',
        title: 'Beaver County Democratic Party County Committee Member, Precinct ROCHESTER WARD 01',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-beaver-dem-east-rochester', {
        jurisdiction_key: paBeaverDem.source_key,
        district_key: 'tiger:vtd:42007000670',
        office_type_id: 'party-precinct-committee',
        title: 'Beaver County Democratic Party County Committee Member, Precinct EAST ROCHESTER',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-bucks-dem-county', {
        jurisdiction_key: paBucksDem.source_key,
        district_key: `county_approx:${paBucksDem.source_key}`,
        office_type_id: 'party-precinct-committee',
        title: 'Bucks County Democratic Party County Committee Member',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-bucks-dem-bedminster-east', {
        jurisdiction_key: paBucksDem.source_key,
        district_key: 'tiger:vtd:42017000010',
        office_type_id: 'party-precinct-committee',
        title:
          'Bucks County Democratic Party County Committee Member, Precinct BEDMINSTER DISTRICT EAST',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-bucks-dem-bensalem-le1', {
        jurisdiction_key: paBucksDem.source_key,
        district_key: 'tiger:vtd:42017000030',
        office_type_id: 'party-precinct-committee',
        title:
          'Bucks County Democratic Party County Committee Member, Precinct BENSALEM DISTRICT LOWER EAST DIVISION 01',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-bucks-dem-doylestown-w1', {
        jurisdiction_key: paBucksDem.source_key,
        district_key: 'tiger:vtd:42017000832',
        office_type_id: 'party-precinct-committee',
        title: 'Bucks County Democratic Party County Committee Member, Precinct DOYLESTOWN WARD 01',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-bucks-dem-doylestown-w1-d1', {
        jurisdiction_key: paBucksDem.source_key,
        district_key: 'tiger:vtd:42017000890',
        office_type_id: 'party-precinct-committee',
        title:
          'Bucks County Democratic Party County Committee Member, Precinct DOYLESTOWN WARD 01 DISTRICT 01',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-lycoming-rep-anthony', {
        jurisdiction_key: paLycomingRep.source_key,
        district_key: 'tiger:vtd:42081000010',
        office_type_id: 'party-precinct-committee',
        title: 'Lycoming County Republican Party County Committee Member, Precinct ANTHONY',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('pa-lycoming-rep-hughesville-w1', {
        jurisdiction_key: paLycomingRep.source_key,
        district_key: 'tiger:vtd:42081000200',
        office_type_id: 'party-precinct-committee',
        title:
          'Lycoming County Republican Party County Committee Member, Precinct HUGHESVILLE WARD 01',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('nj-sussex-dem-andover-boro-1', {
        jurisdiction_key: njSussexDem.source_key,
        district_key: 'tiger:vtd:3403700001',
        office_type_id: 'party-precinct-committee',
        title:
          'Sussex County Democratic Party County Committee Member, Precinct Andover borough voting district 1',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('nj-sussex-dem-andover-twp-1', {
        jurisdiction_key: njSussexDem.source_key,
        district_key: 'tiger:vtd:3403700002',
        office_type_id: 'party-precinct-committee',
        title:
          'Sussex County Democratic Party County Committee Member, Precinct Andover township voting district 1',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('mo-greene-dem-county', {
        jurisdiction_key: moGreeneDem.source_key,
        district_key: 'county_approx:party:MO:29077:democratic',
        office_type_id: 'party-precinct-committee',
        title: 'Greene County Democratic Party Committeeman or Committeewoman',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('or-multnomah-dem-2801', {
        jurisdiction_key: orMultnomahDem.source_key,
        district_key: 'precinct:OR:41051:2801',
        office_type_id: 'party-precinct-committee',
        title: 'Multnomah County Democratic Party Precinct Committee Person, Precinct 2801',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
    ];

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
    const offices = rawOffices.map(bodyOfficeOf);
    const forUnit = (key: string) => offices.filter((o) => o.jurisdictionKey === key);

    // Beaver County PA: Rochester Borough 1 and Rochester Township 1 MUST NEVER share 42007001430.
    const rochesterBoro = matchPartyOffice({
      officeTitle: 'Committeeperson',
      seat: 'Rochester Borough 1',
      unitName: paBeaverDem.name,
      unitOffices: forUnit(paBeaverDem.source_key),
      records,
    });
    const rochesterTwp = matchPartyOffice({
      officeTitle: 'Committeeperson',
      seat: 'Rochester Township 1',
      unitName: paBeaverDem.name,
      unitOffices: forUnit(paBeaverDem.source_key),
      records,
    });
    expect(rochesterBoro).toEqual({ listed: 'seat_unknown' });
    expect(rochesterTwp).toEqual({ listed: 'seat_unknown' });

    // Bare Committeeman / Committeewoman / Committeeperson match real Bucks & Lycoming PA 2020 VTDs
    // and are held (precinct_vtd_unverified) rather than seated on 2020 boundaries.
    expect(
      matchPartyOffice({
        officeTitle: 'Committeeperson',
        seat: 'Bedminster Township East',
        unitName: paBucksDem.name,
        unitOffices: forUnit(paBucksDem.source_key),
        records,
      }),
    ).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'pa-bucks-dem-bedminster-east',
    });
    expect(
      matchPartyOffice({
        officeTitle: 'Committeeperson',
        seat: 'Bensalem Township Lower East 1',
        unitName: paBucksDem.name,
        unitOffices: forUnit(paBucksDem.source_key),
        records,
      }),
    ).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'pa-bucks-dem-bensalem-le1',
    });
    expect(
      matchPartyOffice({
        officeTitle: 'Committeeman',
        seat: 'Anthony',
        unitName: paLycomingRep.name,
        unitOffices: forUnit(paLycomingRep.source_key),
        records,
      }),
    ).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'pa-lycoming-rep-anthony',
    });
    expect(
      matchPartyOffice({
        officeTitle: 'Committeewoman',
        seat: 'Hughesville 1',
        unitName: paLycomingRep.name,
        unitOffices: forUnit(paLycomingRep.source_key),
        records,
      }),
    ).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'pa-lycoming-rep-hughesville-w1',
    });

    // Unknown precinct returns seat_unknown rather than falling back to county_approx.
    expect(
      matchPartyOffice({
        officeTitle: 'Committeeperson',
        seat: 'Nonexistent Township 99',
        unitName: paBucksDem.name,
        unitOffices: forUnit(paBucksDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Sussex NJ: unclear class with both borough and township returns seat_unknown; two different
    // known classes never match; explicit borough resolves uniquely and holds on 2020 VTD.
    expect(
      matchPartyOffice({
        officeTitle: 'County Committee Member',
        seat: 'Andover District 1',
        unitName: njSussexDem.name,
        unitOffices: forUnit(njSussexDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });
    expect(
      matchPartyOffice({
        officeTitle: 'County Committee Member',
        seat: 'Andover Borough District 1',
        unitName: njSussexDem.name,
        unitOffices: forUnit(njSussexDem.source_key),
        records,
      }),
    ).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'nj-sussex-dem-andover-boro-1',
    });
    expect(
      matchPartyOffice({
        officeTitle: 'County Committee Member',
        seat: 'Andover Township District 1',
        unitName: njSussexDem.name,
        unitOffices: forUnit(njSussexDem.source_key),
        records,
      }),
    ).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'nj-sussex-dem-andover-twp-1',
    });

    // Greene MO: Central Committeeman / Committeewoman seats on the county_approx party committee.
    expect(
      matchPartyOffice({
        officeTitle: 'Central Committeeman',
        seat: '1st Ward A',
        unitName: moGreeneDem.name,
        unitOffices: forUnit(moGreeneDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mo-greene-dem-county', seat: '1st Ward A' });

    // 2026 official precinct boundary (OR Multnomah, not tiger:vtd:) still resolves directly.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeperson',
        seat: '2801',
        unitName: orMultnomahDem.name,
        unitOffices: forUnit(orMultnomahDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'or-multnomah-dem-2801', seat: '2801' });
  });

  it('strips generic multi-word member/board role labels as seat without stripping executive/officer roles, and classifies Chief of Police/Marshal', () => {
    for (const genericSeat of [
      'School Committee Member',
      'City Councilor',
      'Town Councilor',
      'Council Member',
      'City Council Member',
      'Town Council Member',
      'Board of Commissioners',
      'Board of County Commissioners',
      'Board of Supervisors',
      'Board of Education',
      'Police Juror',
      'Magistrate',
    ]) {
      expect(
        effectiveDirectorySeat({
          seat: genericSeat,
          role: null,
          office_title: 'Governing Body',
          body_name: 'Governing Body',
        }),
        genericSeat,
      ).toBeNull();
    }

    // Executive/officer titles and real seat labels must NEVER be stripped.
    for (const preservedSeat of [
      'Mayor',
      'Secretary',
      'Treasurer',
      'District 1',
      'Ward 4',
      'At-Large',
      'Position 2',
      'Appling County',
    ]) {
      expect(
        effectiveDirectorySeat({
          seat: preservedSeat,
          role: null,
          office_title: 'Governing Body',
          body_name: 'Governing Body',
        }),
        preservedSeat,
      ).toBe(preservedSeat);
    }

    expect(canonicalRowOfficerFamily('Chief of Police')).toBe('police_chief');
    expect(canonicalRowOfficerFamily('Town Marshal')).toBe('police_chief');
    expect(canonicalRowOfficerFamily('Marshal')).toBe('police_chief');
    expect(canonicalRowOfficerFamily('Deputy Marshal')).toBeNull();
    expect(canonicalRowOfficerFamily('Assistant Chief of Police')).toBeNull();
  });

  it('refuses cross-county unit matches when unit_county is present and disambiguates same-named units across counties', () => {
    const units: BJurisdiction[] = [
      rowJurisdiction('county:27001', { state: 'MN', kind: 'county', name: 'Aitkin County' }),
      rowJurisdiction('county:27007', { state: 'MN', kind: 'county', name: 'Beltrami County' }),
      rowJurisdiction('census:279001', {
        state: 'MN',
        kind: 'township',
        name: 'Liberty Township',
        parent_key: 'county:27007',
      }),
      rowJurisdiction('census:279002', {
        state: 'MN',
        kind: 'township',
        name: 'Franklin Township',
        parent_key: 'county:27001',
      }),
      rowJurisdiction('census:279003', {
        state: 'MN',
        kind: 'township',
        name: 'Franklin Township',
        parent_key: 'county:27007',
      }),
    ];

    // Missing Liberty Township in Aitkin must NEVER match Beltrami's Liberty Township.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Liberty', unit_kind: 'township', unit_county: 'Aitkin' },
        units,
      ),
    ).toBeNull();
    // Matching Beltrami County resolves Beltrami's Liberty Township cleanly.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Liberty', unit_kind: 'township', unit_county: 'Beltrami' },
        units,
      ),
    ).toBe('census:279001');
    // Two Franklin Townships across counties are uniquely disambiguated by unit_county.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Franklin', unit_kind: 'township', unit_county: 'Aitkin' },
        units,
      ),
    ).toBe('census:279002');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Franklin', unit_kind: 'township', unit_county: 'Beltrami County' },
        units,
      ),
    ).toBe('census:279003');
  });

  it('places a conservation district by its own name when the row prints a county it is not listed under', () => {
    const units: BJurisdiction[] = [
      rowJurisdiction('county:13007', { state: 'GA', kind: 'county', name: 'Baker County' }),
      rowJurisdiction('county:13205', { state: 'GA', kind: 'county', name: 'Mitchell County' }),
    ];
    const district = (key: string, name: string, county: string) => ({
      source_key: key,
      state: 'GA',
      kind: 'special_district' as const,
      name,
      county,
    });
    const all: readonly DirectoryUnitRef[] = [
      ...units,
      district('census:139001', 'Flint River Soil And Water Cons District', 'Mitchell County'),
      district(
        'census:139002',
        'Boiling Springs Fire District (Mitchell County)',
        'Mitchell County',
      ),
      district('census:139003', 'Union Fire District', 'Mitchell County'),
      district('census:139004', 'Union Fire District 1', 'Baker County'),
      district('census:139005', 'Union Fire District 2', 'Baker County'),
      district('census:139006', 'Fire District 7', 'Mitchell County'),
      district('census:139007', 'Lake Fire District', 'Mitchell County'),
      district('census:139008', 'Lake Fire District', 'Unlisted County'),
      district('census:139009', 'Pine Fire District', 'Mitchell County'),
      district('census:139010', 'Lincoln County Fire District', 'Mitchell County'),
      district('census:139011', 'Oak County Soil And Water Cons District', 'Mitchell County'),
      district('census:139012', 'Twin Rivers Conservation District', 'Mitchell County'),
      district('census:139013', 'Twin Rivers Conservation District', 'Unlisted County'),
    ];
    const unitOf = (unit_name: string, county: string) =>
      matchDirectoryUnit({ unit_name, unit_kind: 'special_district', county }, all);

    expect(unitOf('Flint River Soil and Water Conservation District', 'Mitchell County')).toBe(
      'census:139001',
    );
    expect(unitOf('Flint River Soil and Water Conservation District', 'Baker County')).toBe(
      'census:139001',
    );
    // A name that prints another county is another district.
    expect(unitOf('Boiling Springs Fire District (Baker County)', 'Baker County')).toBeNull();
    expect(unitOf('Boiling Springs Fire District', 'Baker County')).toBeNull();
    // Districts of the row's own county that share the name keep the row ambiguous.
    expect(unitOf('Union Fire District', 'Baker County')).toBeNull();
    // A number without a name of its own counts inside one county.
    expect(unitOf('Fire District 7', 'Baker County')).toBeNull();
    // Two districts of one name in the state.
    expect(unitOf('Lake Fire District', 'Baker County')).toBeNull();
    expect(unitOf('Twin Rivers Conservation District', 'Baker County')).toBeNull();
    // The listing can lack the fire district the row means: its namesake elsewhere is another one.
    expect(unitOf('Pine Fire District', 'Baker County')).toBeNull();
    expect(unitOf('Lincoln Fire District', 'Baker County')).toBeNull();
    // The word county is part of a name outside the row's county.
    expect(unitOf('Oak Soil and Water Conservation District', 'Baker County')).toBeNull();
  });

  it('places a city or school district without a county when the listing has nothing of the county of the row', () => {
    const units: readonly DirectoryUnitRef[] = [
      { source_key: 'census:220101', kind: 'county', name: 'Caddo Parish', state: 'LA' },
      {
        source_key: 'census:220102',
        kind: 'city',
        name: 'Shreveport city',
        state: 'LA',
        county: 'Caddo Parish',
      },
      { source_key: 'census:220201', kind: 'city', name: 'Baton Rouge city', state: 'LA' },
      { source_key: 'census:220202', kind: 'city', name: 'Zachary city', state: 'LA' },
      {
        source_key: 'census:220203',
        kind: 'school_district',
        name: 'Zachary Community School District',
        state: 'LA',
      },
      { source_key: 'census:220204', kind: 'city', name: 'New Orleans city', state: 'LA' },
      { source_key: 'state:LA', kind: 'state', name: 'Louisiana', state: 'LA' },
    ];
    const unitOf = (
      unit_name: string,
      unit_kind: Parameters<typeof matchDirectoryUnit>[0]['unit_kind'],
      county: string,
    ) => matchDirectoryUnit({ unit_name, unit_kind, county }, units);

    expect(unitOf('Zachary', 'city', 'East Baton Rouge')).toBe('census:220202');
    expect(unitOf('Baton Rouge', 'city', 'East Baton Rouge')).toBe('census:220201');
    expect(unitOf('New Orleans', 'city', 'Orleans')).toBe('census:220204');
    expect(unitOf('Zachary Community School District', 'school_district', 'East Baton Rouge')).toBe(
      'census:220203',
    );
    // A unit with another known county, and a county whose places are known.
    expect(unitOf('Shreveport', 'city', 'East Baton Rouge')).toBeNull();
    expect(unitOf('Baton Rouge', 'city', 'Caddo')).toBeNull();
    // Rows on the county itself and rows without a kind keep the strict rule.
    expect(unitOf('East Baton Rouge Parish', 'county', 'East Baton Rouge')).toBeNull();
    expect(unitOf('Louisiana', null, 'East Baton Rouge')).toBeNull();
    // The listing has the county itself: the city without a county is not known to be in it.
    expect(
      matchDirectoryUnit({ unit_name: 'Zachary', unit_kind: 'city', county: 'Orleans' }, [
        ...units,
        { source_key: 'census:220301', kind: 'county', name: 'Orleans Parish', state: 'LA' },
      ]),
    ).toBeNull();
    // A county field without a name says nothing.
    expect(unitOf('Zachary', 'city', '-')).toBeNull();
    // Two units of one name.
    expect(
      matchDirectoryUnit({ unit_name: 'Zachary', unit_kind: 'city', county: 'East Baton Rouge' }, [
        ...units,
        { source_key: 'census:220205', kind: 'city', name: 'Zachary city', state: 'LA' },
      ]),
    ).toBeNull();
  });

  it('eliminates 51-state unit, party, named-seat, and graduated multi-seat placement drops fail-closed', () => {
    const units: BJurisdiction[] = [
      rowJurisdiction('census:539001', {
        state: 'WA',
        kind: 'special_district',
        name: 'Skagit County Public Hospital District 1',
      }),
      rowJurisdiction('census:539002', {
        state: 'WA',
        kind: 'special_district',
        name: 'Clallam County Public Hospital District 2',
      }),
      rowJurisdiction('census:539003', {
        state: 'WA',
        kind: 'special_district',
        name: 'Whitman County Public Hospital District 1-A',
      }),
      rowJurisdiction('census:539004', {
        state: 'WA',
        kind: 'special_district',
        name: 'King County Public Hospital District 2',
      }),
      rowJurisdiction('census:539005', {
        state: 'WA',
        kind: 'school_district',
        name: 'Clarkston School District J 250 185',
      }),
      rowJurisdiction('census:089001', {
        state: 'CO',
        kind: 'school_district',
        name: 'Brush School District RE-2J',
      }),
      rowJurisdiction('census:089002', {
        state: 'CO',
        kind: 'school_district',
        name: 'Bennett School District 29-J',
      }),
      rowJurisdiction('census:499001', {
        state: 'UT',
        kind: 'school_district',
        name: 'Logan School District',
      }),
      rowJurisdiction('census:499002', {
        state: 'UT',
        kind: 'school_district',
        name: 'Salt Lake City School District',
      }),
      rowJurisdiction('census:150001', {
        state: 'HI',
        kind: 'city',
        name: 'Honolulu City and County',
      }),
      rowJurisdiction('census:519001', {
        state: 'VA',
        kind: 'special_district',
        name: 'Colonial Soil and Water Conservation District',
      }),
      rowJurisdiction('state:FL', { state: 'FL', kind: 'state', name: 'Florida' }),
      rowJurisdiction('census:129999', { state: 'FL', kind: 'city', name: 'Florida City' }),
      rowJurisdiction('state:MA', { state: 'MA', kind: 'state', name: 'Massachusetts' }),
      rowJurisdiction('census:250001', { state: 'MA', kind: 'county', name: 'Barnstable County' }),
      rowJurisdiction('census:360055', { state: 'NY', kind: 'county', name: 'Monroe County' }),
      rowJurisdiction('census:470157', { state: 'TN', kind: 'city', name: 'Memphis city' }),
      rowJurisdiction('census:510059', {
        state: 'VA',
        kind: 'school_district',
        name: 'Fairfax County Public Schools',
      }),
      rowJurisdiction('party:IL:17031:democratic', {
        state: 'IL',
        kind: 'party',
        name: 'Cook County Democratic Party',
      }),
      rowJurisdiction('party:ID:16001:democratic', {
        state: 'ID',
        kind: 'party',
        name: 'Ada County Democratic Party',
      }),
      rowJurisdiction('party:MA:25025:democratic', {
        state: 'MA',
        kind: 'party',
        name: 'Suffolk County Democratic Party',
      }),
    ];

    expect(
      matchDirectoryUnit(
        { unit_name: 'Skagit Hosp Dist 01', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:539001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Clallam Publ Hosp Dist 02', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:539002');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Whitman Hosp Dist 1a', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:539003');
    expect(
      matchDirectoryUnit(
        { unit_name: 'King Co Hosp Dist 2 Kirkland', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:539004');
    expect(
      matchDirectoryUnit(
        { unit_name: 'King Co Hosp Dist 4 Snoqualmie', unit_kind: 'special_district' },
        units,
      ),
    ).toBeNull();
    expect(
      matchDirectoryUnit(
        { unit_name: 'Clarkston SD J250-185', unit_kind: 'school_district' },
        units,
      ),
    ).toBe('census:539005');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Brush RE-2(J) School District', unit_kind: 'school_district' },
        units,
      ),
    ).toBe('census:089001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Bennett 29J School District', unit_kind: 'school_district' },
        units,
      ),
    ).toBe('census:089002');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Logan City School District', unit_kind: 'school_district' },
        units,
      ),
    ).toBe('census:499001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Salt Lake School District', unit_kind: 'school_district' },
        units,
      ),
    ).toBe('census:499002');
    expect(matchDirectoryUnit({ unit_name: 'Honolulu', unit_kind: 'city' }, units)).toBe(
      'census:150001',
    );

    const officeRows: BOffice[] = [
      rowOffice('fl-pd-1', {
        jurisdiction_key: 'state:FL',
        office_type_id: 'county-row-other',
        title: 'Public Defender, Judicial Circuit 1',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ma-berkshire-sheriff', {
        jurisdiction_key: 'state:MA',
        office_type_id: 'sheriff',
        title: 'Berkshire County Sheriff',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ma-barnstable-sheriff', {
        jurisdiction_key: 'census:250001',
        office_type_id: 'sheriff',
        title: 'Barnstable County Sheriff',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('va-colonial-swcd', {
        jurisdiction_key: 'census:519001',
        office_type_id: 'soil-water-conservation-board',
        title: 'Colonial Soil and Water Conservation District Directors',
        seats: 5,
        placeholder: false,
      }),
      rowOffice('ny-monroe-leg', {
        jurisdiction_key: 'census:360055',
        office_type_id: 'county-commission',
        title: 'Monroe County Legislature',
        seats: 29,
        placeholder: false,
      }),
      rowOffice('tn-memphis-council', {
        jurisdiction_key: 'census:470157',
        office_type_id: 'city-council',
        title: 'Memphis city Council',
        seats: 13,
        placeholder: false,
      }),
      rowOffice('va-fairfax-sb-braddock', {
        jurisdiction_key: 'census:510059',
        office_type_id: 'school-board',
        title: 'Fairfax County Public Schools School Board, Braddock District',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('va-fairfax-sb-atlarge', {
        jurisdiction_key: 'census:510059',
        office_type_id: 'school-board',
        title: 'Fairfax County Public Schools School Board, At Large',
        seats: 3,
        placeholder: false,
      }),
      rowOffice('il-cook-ward-twp', {
        jurisdiction_key: 'party:IL:17031:democratic',
        office_type_id: 'party-committee',
        title: 'Cook County Democratic Party Ward or Township Committeeperson',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('id-ada-officer', {
        jurisdiction_key: 'party:ID:16001:democratic',
        office_type_id: 'party-committee',
        title: 'Ada County Democratic Party Officer',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('ma-suffolk-ward-town', {
        jurisdiction_key: 'party:MA:25025:democratic',
        office_type_id: 'party-precinct-committee',
        title: 'Suffolk County Democratic Party Ward and Town Committee Member',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
    ];

    const placed = placeDirectoryRows({
      units,
      offices: officeRows.map(bodyOfficeOf),
      records: new Map(officeRows.map((o) => [o.slug, o])),
      rows: [
        holderFrom({
          directory: 'fl-fpda-public-defenders',
          unit: { state: 'FL', name: 'Florida', kind: null, county: null },
          officeTitle: 'Public Defender, Judicial Circuit 1',
          seat: 'Judicial Circuit 1',
          holder: syntheticHolder('Morgan Gulf', 'Morgan', 'Gulf'),
          sourceUrl: 'https://www.flpda.example.org/board-of-directors',
          quote: 'Public Defender, Judicial Circuit 1 | Morgan Gulf',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ma-msa-sheriffs',
          unit: { state: 'MA', name: 'Berkshire County', kind: 'county', county: null },
          officeTitle: 'Sheriff',
          holder: syntheticHolder('Casey Hills', 'Casey', 'Hills'),
          sourceUrl: 'https://www.masssheriffs.example.org/berkshire',
          quote: 'Berkshire County Sheriff Casey Hills',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ma-msa-sheriffs',
          unit: { state: 'MA', name: 'Barnstable County', kind: 'county', county: null },
          officeTitle: 'Sheriff',
          holder: syntheticHolder('Riley Cape', 'Riley', 'Cape'),
          sourceUrl: 'https://www.masssheriffs.example.org/barnstable',
          quote: 'Barnstable County Sheriff Riley Cape',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'va-elect-local-schedules',
          unit: { state: 'VA', name: 'Colonial', kind: 'special_district', county: null },
          officeTitle: 'Soil and Water Conservation District Directors',
          bodyName: 'Soil and Water Conservation District Directors',
          termYears: 4,
          sourceUrl: 'https://www.elections.virginia.example.gov/SWCD_27_39.pdf',
          quote: 'Colonial 4 year term',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ny-monroe-legislature',
          unit: { state: 'NY', name: 'Monroe County', kind: 'county', county: null },
          officeTitle: 'County Legislator',
          bodyName: 'County Legislature',
          seat: 'District 29',
          holder: syntheticHolder('Taylor Genesee', 'Taylor', 'Genesee'),
          sourceUrl: 'https://www.monroecounty.example.gov/legislature',
          quote: 'District 29 | Taylor Genesee',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ny-monroe-legislature',
          unit: { state: 'NY', name: 'Monroe County', kind: 'county', county: null },
          officeTitle: 'County Legislator',
          bodyName: 'County Legislature',
          seat: 'District 30',
          holder: syntheticHolder('Drew Outbound', 'Drew', 'Outbound'),
          sourceUrl: 'https://www.monroecounty.example.gov/legislature',
          quote: 'District 30 | Drew Outbound',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'tn-memphis-council',
          unit: { state: 'TN', name: 'Memphis', kind: 'city', county: 'Shelby' },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'Super District 8, Position 2',
          holder: syntheticHolder('Jordan Bluff', 'Jordan', 'Bluff'),
          sourceUrl: 'https://memphistn.example.gov/city-council/',
          quote: 'Super District 8, Position 2 | Jordan Bluff',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'va-fairfax-school-board',
          unit: {
            state: 'VA',
            name: 'Fairfax County Public Schools',
            kind: 'school_district',
            county: 'Fairfax',
          },
          officeTitle: 'School Board Member',
          bodyName: 'School Board',
          seat: 'Braddock District',
          holder: syntheticHolder('Avery Braddock', 'Avery', 'Braddock'),
          sourceUrl: 'https://www.fcps.example.edu/school-board',
          quote: 'Braddock District | Avery Braddock',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'il-cook-democratic-committeepersons',
          unit: { state: 'IL', name: 'Cook County Democratic Party', kind: null, county: null },
          officeTitle: 'Township Committeeperson, Barrington Township',
          seat: 'Barrington Township',
          holder: syntheticHolder('Quinn Cook', 'Quinn', 'Cook'),
          sourceUrl: 'https://www.cookcountydems.example.com/committeepersons',
          quote: 'Barrington Township | Quinn Cook',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ut-democratic-county-officers',
          unit: {
            state: 'ID',
            name: 'Ada County Democratic Party',
            kind: null,
            county: null,
          },
          officeTitle: 'County Party Vice Chair',
          seat: 'Ada County',
          holder: syntheticHolder('Pat Wasatch', 'Pat', 'Wasatch'),
          sourceUrl: 'https://utahdemocrats.example.org/county-parties',
          quote: 'Ada County Vice Chair | Pat Wasatch',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ma-democratic-local-committee-chairs',
          unit: { state: 'MA', name: 'Suffolk County Democratic Party', kind: null, county: null },
          officeTitle: 'Democratic Town/Ward Committee Chair',
          seat: 'Boston Ward 5',
          holder: syntheticHolder('Sam Beacon', 'Sam', 'Beacon'),
          sourceUrl: 'https://massdems.example.org/local-committees',
          quote: 'Boston Ward 5 Chair | Sam Beacon',
          readOn: TODAY,
        }),
      ],
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      ['fl-pd-1', 'Morgan Gulf', 'Judicial Circuit 1'],
      ['ma-berkshire-sheriff', 'Casey Hills', null],
      ['ma-barnstable-sheriff', 'Riley Cape', null],
      ['ny-monroe-leg', 'Taylor Genesee', 'District 29'],
      ['tn-memphis-council', 'Jordan Bluff', 'Super District 8, Position 2'],
      ['va-fairfax-sb-braddock', 'Avery Braddock', 'Braddock District'],
      ['il-cook-ward-twp', 'Quinn Cook', 'Barrington Township'],
      ['id-ada-officer', 'Pat Wasatch', 'Ada County'],
      ['ma-suffolk-ward-town', 'Sam Beacon', 'Boston Ward 5'],
    ]);
    expect(placed.facts.some((f) => f.key === 'va-colonial-swcd' && f.field === 'term_years')).toBe(
      true,
    );
    expect(placed.counts['seat_unknown']).toBe(1);
    expect(placed.counts['unit_unmatched'] ?? 0).toBe(0);
  });

  it('disambiguates Midwest bare townships and Ohio school districts strictly by county and legal class', () => {
    const ohUnits = [
      { source_key: 'census:391030', kind: 'county' as const, name: 'Medina County', state: 'OH' },
      { source_key: 'census:391510', kind: 'county' as const, name: 'Stark County', state: 'OH' },
      {
        source_key: 'census:391550',
        kind: 'county' as const,
        name: 'Trumbull County',
        state: 'OH',
      },
      { source_key: 'census:391150', kind: 'county' as const, name: 'Morgan County', state: 'OH' },
      {
        source_key: 'census:390310',
        kind: 'county' as const,
        name: 'Coshocton County',
        state: 'OH',
      },
      {
        source_key: 'census:391170',
        kind: 'county' as const,
        name: 'Morrow County',
        state: 'OH',
      },
      // Medina County townships & duplicate-named townships in other Ohio counties
      {
        source_key: 'census:391031',
        kind: 'township' as const,
        name: 'Homer township',
        state: 'OH',
        county: 'Medina County',
      },
      {
        source_key: 'census:391151',
        kind: 'township' as const,
        name: 'Homer township',
        state: 'OH',
        county: 'Morgan County',
      },
      {
        source_key: 'census:391032',
        kind: 'township' as const,
        name: 'Lafayette township',
        state: 'OH',
        county: 'Medina County',
      },
      {
        source_key: 'census:390311',
        kind: 'township' as const,
        name: 'Lafayette township',
        state: 'OH',
        county: 'Coshocton County',
      },
      {
        source_key: 'census:391033',
        kind: 'township' as const,
        name: 'Liverpool township',
        state: 'OH',
        county: 'Medina County',
      },
      {
        source_key: 'census:390291',
        kind: 'township' as const,
        name: 'Liverpool township',
        state: 'OH',
        county: 'Columbiana County',
      },
      // Medina city + Medina township collision inside the same county
      {
        source_key: 'census:391034',
        kind: 'city' as const,
        name: 'Medina city',
        state: 'OH',
        county: 'Medina County',
      },
      {
        source_key: 'census:391035',
        kind: 'township' as const,
        name: 'Medina township',
        state: 'OH',
        county: 'Medina County',
      },
      // Stark County townships + cross-county twins
      {
        source_key: 'census:391511',
        kind: 'township' as const,
        name: 'Bethlehem township',
        state: 'OH',
        county: 'Stark County',
      },
      {
        source_key: 'census:390312',
        kind: 'township' as const,
        name: 'Bethlehem township',
        state: 'OH',
        county: 'Coshocton County',
      },
      {
        source_key: 'census:391512',
        kind: 'township' as const,
        name: 'Jackson township',
        state: 'OH',
        county: 'Stark County',
      },
      {
        source_key: 'census:390791',
        kind: 'township' as const,
        name: 'Jackson township',
        state: 'OH',
        county: 'Jackson County',
      },
      // Trumbull County townships + cross-county twins
      {
        source_key: 'census:391551',
        kind: 'township' as const,
        name: 'Bloomfield township',
        state: 'OH',
        county: 'Trumbull County',
      },
      {
        source_key: 'census:390792',
        kind: 'township' as const,
        name: 'Bloomfield township',
        state: 'OH',
        county: 'Jackson County',
      },
      {
        source_key: 'census:391552',
        kind: 'township' as const,
        name: 'Liberty township',
        state: 'OH',
        county: 'Trumbull County',
      },
      {
        source_key: 'census:390411',
        kind: 'township' as const,
        name: 'Liberty township',
        state: 'OH',
        county: 'Delaware County',
      },
      {
        source_key: 'census:391553',
        kind: 'township' as const,
        name: 'Newton township',
        state: 'OH',
        county: 'Trumbull County',
      },
      {
        source_key: 'census:391091',
        kind: 'township' as const,
        name: 'Newton township',
        state: 'OH',
        county: 'Miami County',
      },
      {
        source_key: 'census:391554',
        kind: 'township' as const,
        name: 'Vernon township',
        state: 'OH',
        county: 'Trumbull County',
      },
      {
        source_key: 'census:390271',
        kind: 'township' as const,
        name: 'Vernon township',
        state: 'OH',
        county: 'Clinton County',
      },
      // Ohio school districts across Medina, Morrow, and Stark counties
      {
        source_key: 'census:391036',
        kind: 'school_district' as const,
        name: 'Highland Local School District',
        state: 'OH',
        county: 'Medina County',
      },
      {
        source_key: 'census:391171',
        kind: 'school_district' as const,
        name: 'Highland Local School District',
        state: 'OH',
        county: 'Morrow County',
      },
      {
        source_key: 'census:391513',
        kind: 'school_district' as const,
        name: 'Canton Local School District',
        state: 'OH',
        county: 'Stark County',
      },
      {
        source_key: 'census:391514',
        kind: 'school_district' as const,
        name: 'Canton City School District',
        state: 'OH',
        county: 'Stark County',
      },
      {
        source_key: 'census:391515',
        kind: 'school_district' as const,
        name: 'Jackson Local School District',
        state: 'OH',
        county: 'Stark County',
      },
      {
        source_key: 'census:391071',
        kind: 'school_district' as const,
        name: 'Coldwater Exempted Village School District',
        state: 'OH',
        county: 'Mercer County',
      },
    ];

    // Medina County bare townships
    expect(
      matchDirectoryUnit(
        { unit_name: 'Homer', unit_kind: 'township', unit_county: 'Medina' },
        ohUnits,
      ),
    ).toBe('census:391031');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Lafayette', unit_kind: 'township', unit_county: 'Medina' },
        ohUnits,
      ),
    ).toBe('census:391032');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Liverpool', unit_kind: 'township', unit_county: 'Medina' },
        ohUnits,
      ),
    ).toBe('census:391033');

    // Stark County bare townships
    expect(
      matchDirectoryUnit(
        { unit_name: 'Bethlehem', unit_kind: 'township', unit_county: 'Stark' },
        ohUnits,
      ),
    ).toBe('census:391511');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Jackson', unit_kind: 'township', unit_county: 'Stark' },
        ohUnits,
      ),
    ).toBe('census:391512');

    // Trumbull County bare townships
    expect(
      matchDirectoryUnit(
        { unit_name: 'Bloomfield', unit_kind: 'township', unit_county: 'Trumbull' },
        ohUnits,
      ),
    ).toBe('census:391551');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Liberty', unit_kind: 'township', unit_county: 'Trumbull' },
        ohUnits,
      ),
    ).toBe('census:391552');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Newton', unit_kind: 'township', unit_county: 'Trumbull' },
        ohUnits,
      ),
    ).toBe('census:391553');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Vernon', unit_kind: 'township', unit_county: 'Trumbull' },
        ohUnits,
      ),
    ).toBe('census:391554');

    // Bare township with unit_kind: null resolves when office_title clearly names a township office
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Medina',
          unit_kind: null,
          unit_county: 'Medina',
          office_title: 'Township Trustee',
        },
        ohUnits,
      ),
    ).toBe('census:391035');

    // Negative ambiguity guard: bare name with ambiguous unit_kind and non-township title NEVER
    // collides with city/township/county in the same county
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Medina',
          unit_kind: null,
          unit_county: 'Medina',
          office_title: 'Trustee',
        },
        ohUnits,
      ),
    ).toBeNull();

    // Negative ambiguity guard: bare township without county fails closed across duplicate counties
    expect(matchDirectoryUnit({ unit_name: 'Homer', unit_kind: 'township' }, ohUnits)).toBeNull();

    // Negative cross-county guard: never match a township in a different county
    expect(
      matchDirectoryUnit(
        { unit_name: 'Homer', unit_kind: 'township', unit_county: 'Stark' },
        ohUnits,
      ),
    ).toBeNull();

    // Ohio Local, City, and Exempted Village School Districts with county + legal-class guards
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Highland Local School District',
          unit_kind: 'school_district',
          unit_county: 'Medina',
        },
        ohUnits,
      ),
    ).toBe('census:391036');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Highland LSD',
          unit_kind: 'school_district',
          unit_county: 'Medina',
        },
        ohUnits,
      ),
    ).toBe('census:391036');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Highland School District',
          unit_kind: 'school_district',
          unit_county: 'Medina',
        },
        ohUnits,
      ),
    ).toBe('census:391036');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Canton Local School District',
          unit_kind: 'school_district',
          unit_county: 'Stark',
        },
        ohUnits,
      ),
    ).toBe('census:391513');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Canton City School District',
          unit_kind: 'school_district',
          unit_county: 'Stark',
        },
        ohUnits,
      ),
    ).toBe('census:391514');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Coldwater EVSD',
          unit_kind: 'school_district',
          unit_county: 'Mercer',
        },
        ohUnits,
      ),
    ).toBe('census:391071');
    // Explicit conflicting school legal classes (City vs Local) must never cross-match
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Jackson City School District',
          unit_kind: 'school_district',
          unit_county: 'Stark',
        },
        ohUnits,
      ),
    ).toBeNull();
    // Ambiguous duplicate Local School District without county must fail closed
    expect(
      matchDirectoryUnit(
        { unit_name: 'Highland Local School District', unit_kind: 'school_district' },
        ohUnits,
      ),
    ).toBeNull();
  });

  it('resolves California SDUSD and OCDE school districts without grade-level or cross-county collisions', () => {
    const caSchoolUnits = [
      {
        source_key: 'census:060730',
        kind: 'county' as const,
        name: 'San Diego County',
        state: 'CA',
      },
      { source_key: 'census:060590', kind: 'county' as const, name: 'Orange County', state: 'CA' },
      {
        source_key: 'census:060250',
        kind: 'county' as const,
        name: 'Imperial County',
        state: 'CA',
      },
      {
        source_key: 'census:061110',
        kind: 'county' as const,
        name: 'Ventura County',
        state: 'CA',
      },
      {
        source_key: 'census:060731',
        kind: 'school_district' as const,
        name: 'San Diego City Unified School District',
        state: 'CA',
        county: 'San Diego County',
      },
      {
        source_key: 'census:060591',
        kind: 'school_district' as const,
        name: 'Fullerton Elementary School District',
        state: 'CA',
        county: 'Orange County',
      },
      {
        source_key: 'census:060592',
        kind: 'school_district' as const,
        name: 'Fullerton Joint Union High School District',
        state: 'CA',
        county: 'Orange County',
      },
      {
        source_key: 'census:060593',
        kind: 'school_district' as const,
        name: 'Magnolia Elementary School District',
        state: 'CA',
        county: 'Orange County',
      },
      {
        source_key: 'census:060251',
        kind: 'school_district' as const,
        name: 'Magnolia Union Elementary School District',
        state: 'CA',
        county: 'Imperial County',
      },
      {
        source_key: 'census:060594',
        kind: 'school_district' as const,
        name: 'Ocean View Elementary School District',
        state: 'CA',
        county: 'Orange County',
      },
      {
        source_key: 'census:061111',
        kind: 'school_district' as const,
        name: 'Ocean View Elementary School District',
        state: 'CA',
        county: 'Ventura County',
      },
    ];

    expect(
      matchDirectoryUnit(
        {
          unit_name: 'San Diego Unified School District',
          unit_kind: 'school_district',
          unit_county: 'San Diego',
        },
        caSchoolUnits,
      ),
    ).toBe('census:060731');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Fullerton School District',
          unit_kind: 'school_district',
          unit_county: 'Orange',
        },
        caSchoolUnits,
      ),
    ).toBe('census:060591');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Fullerton Joint Union High School District',
          unit_kind: 'school_district',
          unit_county: 'Orange',
        },
        caSchoolUnits,
      ),
    ).toBe('census:060592');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Magnolia School District',
          unit_kind: 'school_district',
          unit_county: 'Orange',
        },
        caSchoolUnits,
      ),
    ).toBe('census:060593');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Ocean View School District',
          unit_kind: 'school_district',
          unit_county: 'Orange',
        },
        caSchoolUnits,
      ),
    ).toBe('census:060594');
    // Without county, Ocean View across Orange and Ventura stays ambiguous
    expect(
      matchDirectoryUnit(
        { unit_name: 'Ocean View School District', unit_kind: 'school_district' },
        caSchoolUnits,
      ),
    ).toBeNull();
  });

  it('places Iowa County Party Chair rows onto the county party-committee office', () => {
    const unitOffices = [
      {
        slug: 'ia-polk-dem-precinct-member',
        jurisdictionKey: 'party:IA:19153:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 2,
        label: null,
      },
      {
        slug: 'ia-polk-dem-county-chair',
        jurisdictionKey: 'party:IA:19153:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
    ];
    const records = new Map([
      [
        'ia-polk-dem-precinct-member',
        {
          title: 'Polk County Democratic Party Precinct Committee Member',
          placeholder: false,
          district_key: 'county_approx:party:IA:19153:democratic',
        },
      ],
      [
        'ia-polk-dem-county-chair',
        {
          title: 'Polk County Democratic Party County Chair',
          placeholder: false,
          district_key: 'county_approx:party:IA:19153:democratic',
        },
      ],
    ]);

    expect(
      matchPartyOffice({
        officeTitle: 'County Party Chair',
        seat: 'Polk County',
        unitName: 'Polk County Democratic Party',
        unitOffices,
        records,
      }),
    ).toEqual({ slug: 'ia-polk-dem-county-chair', seat: 'Polk County' });
  });

  it('classifies municipal president and county board chair variants without misrouting unmodeled LA chiefs or parish presidents', () => {
    expect(
      classifyDirectoryRole({ office_title: 'President', body_name: null, role: null }, 'city'),
    ).toBe('mayor');
    expect(
      classifyDirectoryRole(
        { office_title: 'Village President', body_name: null, role: null },
        'city',
      ),
    ).toBe('mayor');
    expect(
      classifyDirectoryRole(
        { office_title: 'Mayor-President', body_name: null, role: null },
        'city',
      ),
    ).toBe('mayor');
    // A board president on a county/school board is NOT classified as mayor.
    expect(
      classifyDirectoryRole(
        { office_title: 'President', body_name: 'Board of Education', role: null },
        'school_district',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'County Board Chair', body_name: null, role: 'Chair' },
        'county',
      ),
    ).toBe('member');

    // Arizona general-law town without a separate mayor office falls back cleanly to its undivided council.
    const azCouncil = bodyOfficeOf({
      slug: 'az-gilbert-council',
      jurisdiction_key: 'census:040100',
      office_type_id: 'city-council',
      seats: 7,
      title: 'Gilbert town Council',
      district_key: 'tiger:place:0427400',
    });
    const azRecords = new Map([
      ['az-gilbert-council', { title: 'Gilbert town Council', placeholder: false }],
    ]);
    expect(
      matchMayorWithoutSeparateOffice({
        role: 'mayor',
        officeTitle: 'Mayor',
        bodyOffices: [azCouncil],
        unitOffices: [azCouncil],
        records: azRecords,
      }),
    ).toEqual({ slug: 'az-gilbert-council', seat: null });

    // When a separate mayor office exists, never fall back to the council.
    const azMayor = bodyOfficeOf({
      slug: 'az-phoenix-mayor',
      jurisdiction_key: 'census:040200',
      office_type_id: 'mayor',
      seats: 1,
      title: 'Phoenix city Mayor',
      district_key: 'tiger:place:0455000',
    });
    expect(
      matchMayorWithoutSeparateOffice({
        role: 'mayor',
        officeTitle: 'Mayor',
        bodyOffices: [azCouncil],
        unitOffices: [azCouncil, azMayor],
        records: new Map([
          ...azRecords,
          ['az-phoenix-mayor', { title: 'Phoenix city Mayor', placeholder: false }],
        ]),
      }),
    ).toBeNull();

    // Louisiana police chiefs and parish presidents never misroute when no corresponding office exists.
    const laParishBody = bodyOfficeOf({
      slug: 'la-acadia-police-jury',
      jurisdiction_key: 'census:220001',
      office_type_id: 'county-commission',
      seats: 8,
      title: 'Acadia Parish Governing Body',
      district_key: 'tiger:county:22001',
    });
    const laTownMayor = bodyOfficeOf({
      slug: 'la-crowley-mayor',
      jurisdiction_key: 'census:220101',
      office_type_id: 'mayor',
      seats: 1,
      title: 'Crowley city Mayor',
      district_key: 'tiger:place:2218650',
    });
    const laRecords = new Map([
      ['la-acadia-police-jury', { title: 'Acadia Parish Governing Body', placeholder: false }],
      ['la-crowley-mayor', { title: 'Crowley city Mayor', placeholder: false }],
    ]);
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Chief of Police',
        seat: null,
        unitName: 'Crowley city',
        unitOffices: [laTownMayor],
        records: laRecords,
      }),
    ).toBeNull();
    expect(
      classifyDirectoryRole(
        { office_title: 'Parish President', body_name: null, role: null },
        'county',
      ),
    ).toBe('executive');
    expect(placeMember({ role: 'executive', seat: null }, [laParishBody], [laParishBody])).toEqual({
      listed: 'no_office',
    });
  });

  it('resolves a combined Clerk-Treasurer row onto both separate Clerk and Treasurer township offices', () => {
    const clerkOffice = bodyOfficeOf({
      slug: 'nd-aliceton-township-clerk',
      jurisdiction_key: 'census:380731',
      office_type_id: 'township-officer',
      seats: 1,
      title: 'Aliceton township Clerk',
      district_key: 'tiger:cousub:3807301420',
    });
    const treasurerOffice = bodyOfficeOf({
      slug: 'nd-aliceton-township-treasurer',
      jurisdiction_key: 'census:380731',
      office_type_id: 'township-officer',
      seats: 1,
      title: 'Aliceton township Treasurer',
      district_key: 'tiger:cousub:3807301420',
    });
    const combinedOffice = bodyOfficeOf({
      slug: 'wi-town-clerk-treasurer',
      jurisdiction_key: 'census:550001',
      office_type_id: 'township-officer',
      seats: 1,
      title: 'Example town Clerk-Treasurer',
      district_key: 'tiger:cousub:5500100001',
    });
    const records = new Map([
      ['nd-aliceton-township-clerk', { title: 'Aliceton township Clerk', placeholder: false }],
      [
        'nd-aliceton-township-treasurer',
        { title: 'Aliceton township Treasurer', placeholder: false },
      ],
      ['wi-town-clerk-treasurer', { title: 'Example town Clerk-Treasurer', placeholder: false }],
    ]);

    expect(
      matchCombinedClerkTreasurerOffices({
        officeTitle: 'Clerk/Treasurer',
        unitName: 'Aliceton township',
        unitOffices: [clerkOffice, treasurerOffice],
        records,
      }),
    ).toEqual([
      { slug: 'nd-aliceton-township-clerk', seat: null },
      { slug: 'nd-aliceton-township-treasurer', seat: null },
    ]);

    // When the unit already models a single combined Clerk-Treasurer office, return [] so
    // standard single-office matching places it once without duplicating.
    expect(
      matchCombinedClerkTreasurerOffices({
        officeTitle: 'Clerk-Treasurer',
        unitName: 'Example town',
        unitOffices: [combinedOffice],
        records,
      }),
    ).toEqual([]);
  });

  it('matches Louisiana justice of the peace and constable compound seats without coroner collision', () => {
    const unitKey = 'census:166054';
    const jp1 = bodyOfficeOf({
      slug: 'la-ebr-jp-w2-d1',
      jurisdiction_key: unitKey,
      office_type_id: 'justice-of-the-peace',
      seats: 1,
      title: 'East Baton Rouge Parish Justice of the Peace, Ward 2, District 1',
      district_key: 'parent_fallback:census:166054:ward-2-district-1',
    });
    const jp2 = bodyOfficeOf({
      slug: 'la-ebr-jp-w2-d2',
      jurisdiction_key: unitKey,
      office_type_id: 'justice-of-the-peace',
      seats: 1,
      title: 'East Baton Rouge Parish Justice of the Peace, Ward 2, District 2',
      district_key: 'parent_fallback:census:166054:ward-2-district-2',
    });
    const constable1 = bodyOfficeOf({
      slug: 'la-ebr-constable-w2-d1',
      jurisdiction_key: unitKey,
      office_type_id: 'county-row-other',
      seats: 1,
      title: 'East Baton Rouge Parish Constable, Ward 2, District 1',
      district_key: 'parent_fallback:census:166054:ward-2-district-1',
    });
    const coroner = bodyOfficeOf({
      slug: 'la-ebr-coroner',
      jurisdiction_key: unitKey,
      office_type_id: 'county-row-other',
      seats: 1,
      title: 'East Baton Rouge Parish Coroner',
      district_key: 'county_union:LA:east-baton-rouge-parish',
    });
    const records = new Map([
      [
        jp1.slug,
        {
          title: 'East Baton Rouge Parish Justice of the Peace, Ward 2, District 1',
          placeholder: false,
        },
      ],
      [
        jp2.slug,
        {
          title: 'East Baton Rouge Parish Justice of the Peace, Ward 2, District 2',
          placeholder: false,
        },
      ],
      [
        constable1.slug,
        { title: 'East Baton Rouge Parish Constable, Ward 2, District 1', placeholder: false },
      ],
      [coroner.slug, { title: 'East Baton Rouge Parish Coroner', placeholder: false }],
    ]);
    const unitOffices = [jp1, jp2, constable1, coroner];

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice of the Peace',
        seat: 'Ward 2, District 1',
        unitName: 'Baton Rouge city',
        unitOffices,
        records,
      }),
    ).toEqual({ slug: 'la-ebr-jp-w2-d1', seat: 'Ward 2, District 1' });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Constable',
        seat: 'Ward 2, District 1',
        unitName: 'Baton Rouge city',
        unitOffices,
        records,
      }),
    ).toEqual({ slug: 'la-ebr-constable-w2-d1', seat: 'Ward 2, District 1' });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Coroner',
        seat: null,
        unitName: 'Baton Rouge city',
        unitOffices,
        records,
      }),
    ).toEqual({ slug: 'la-ebr-coroner', seat: null });
  });

  it('expands Texas CISD abbreviations to Consolidated Independent School District', () => {
    const txUnits = [
      {
        source_key: 'census:480001',
        kind: 'school_district' as const,
        name: 'Lamar Consolidated Independent School District',
        state: 'TX',
        county: 'Fort Bend County',
      },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Lamar CISD', unit_kind: 'school_district', unit_county: 'Fort Bend County' },
        txUnits,
      ),
    ).toBe('census:480001');
  });

  it('seats Michigan 2026 precinct delegates across Pontiac, Novi, Rochester Hills, DeWitt, Muskegon, and Bay City without collisions', () => {
    const oaklandDem = rowJurisdiction('party:MI:26125:democratic', {
      kind: 'party',
      name: 'Oakland County Democratic Party',
      state: 'MI',
    });
    const clintonDem = rowJurisdiction('party:MI:26037:democratic', {
      kind: 'party',
      name: 'Clinton County Democratic Party',
      state: 'MI',
    });
    const muskegonDem = rowJurisdiction('party:MI:26121:democratic', {
      kind: 'party',
      name: 'Muskegon County Democratic Party',
      state: 'MI',
    });
    const bayDem = rowJurisdiction('party:MI:26017:democratic', {
      kind: 'party',
      name: 'Bay County Democratic Party',
      state: 'MI',
    });
    const wayneDem = rowJurisdiction('party:MI:26163:democratic', {
      kind: 'party',
      name: 'Wayne County Democratic Party',
      state: 'MI',
    });

    const mkOffice = (
      slug: string,
      unit: BJurisdiction,
      districtKey: string,
      label: string,
    ): BOffice =>
      rowOffice(slug, {
        jurisdiction_key: unit.source_key,
        district_key: districtKey,
        office_type_id: 'party-precinct-committee',
        seats: 1,
        body_size: null,
        partisan: true,
        placeholder: true,
        title: `${unit.name} Precinct Delegate, Precinct ${label}`,
      });

    const rawOffices: readonly BOffice[] = [
      // Oakland: Pontiac (District N, Precinct M — unique precinct # across city)
      mkOffice(
        'mi-oakland-pontiac-1',
        oaklandDem,
        'precinct:MI:26125:WP-125-65440-01001',
        'City of Pontiac, District 1, Precinct 1',
      ),
      mkOffice(
        'mi-oakland-pontiac-4',
        oaklandDem,
        'precinct:MI:26125:WP-125-65440-02004',
        'City of Pontiac, District 2, Precinct 4',
      ),
      // Oakland: Rochester Hills (District N, Precinct M — unique precinct # across city)
      mkOffice(
        'mi-oakland-rh-13',
        oaklandDem,
        'precinct:MI:26125:WP-125-69035-03013',
        'City of Rochester Hills, District 3, Precinct 13',
      ),
      // Oakland: Novi (both City of Novi and Township of Novi exist!)
      mkOffice(
        'mi-oakland-novi-city-1',
        oaklandDem,
        'precinct:MI:26125:WP-125-59440-00001',
        'City of Novi, Precinct 1',
      ),
      mkOffice(
        'mi-oakland-novi-twp-1',
        oaklandDem,
        'precinct:MI:26125:WP-125-59460-00001',
        'Township of Novi, Precinct 1',
      ),
      // Clinton: De Witt (spaced "De Witt" in ArcGIS vs "DeWitt" in county XLSX; both City & Twp)
      mkOffice(
        'mi-clinton-dewitt-city-1',
        clintonDem,
        'precinct:MI:26037:WP-037-22120-00001',
        'City of De Witt, Precinct 1',
      ),
      mkOffice(
        'mi-clinton-dewitt-twp-2',
        clintonDem,
        'precinct:MI:26037:WP-037-22140-00002',
        'De Witt Township, Precinct 2',
      ),
      // Muskegon: City of Muskegon (Ward N, Precinct M — unique precinct #) + Muskegon Charter Twp
      mkOffice(
        'mi-muskegon-city-3',
        muskegonDem,
        'precinct:MI:26121:WP-121-56320-02003',
        'City of Muskegon, Ward 2, Precinct 3',
      ),
      mkOffice(
        'mi-muskegon-twp-3',
        muskegonDem,
        'precinct:MI:26121:WP-121-56340-00003',
        'Muskegon Charter Township, Precinct 3',
      ),
      // Bay: City of Bay City (double "City of Bay City"; ALL 9 wards have Precinct 1!)
      mkOffice(
        'mi-bay-city-w1-1',
        bayDem,
        'precinct:MI:26017:WP-017-06020-01001',
        'City of Bay City, Ward 1, Precinct 1',
      ),
      mkOffice(
        'mi-bay-city-w3-1',
        bayDem,
        'precinct:MI:26017:WP-017-06020-03001',
        'City of Bay City, Ward 3, Precinct 1',
      ),
      // Wayne: Detroit (ArcGIS omits Ward from PrecinctLongName while clerks may include Ward)
      mkOffice(
        'mi-wayne-detroit-251',
        wayneDem,
        'precinct:MI:26163:WP-163-22000-07251',
        'City of Detroit, Precinct 251',
      ),
    ];

    const records = new Map<string, DirectoryOfficeRecord>(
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
    const offices = rawOffices.map(bodyOfficeOf);
    const forUnit = (key: string) => offices.filter((o) => o.jurisdictionKey === key);

    // Pontiac: District/Ward/omitted-district forms all seat directly on precinct:MI: (not held!)
    for (const seat of [
      'City of Pontiac, Precinct 4',
      'Pontiac, Precinct 4',
      'City of Pontiac, Ward 2, Precinct 4',
      'Pontiac 2-4',
    ]) {
      expect(
        matchPartyOffice({
          officeTitle: 'Precinct Delegate',
          seat,
          unitName: oaklandDem.name,
          unitOffices: forUnit(oaklandDem.source_key),
          records,
        }),
      ).toEqual({ slug: 'mi-oakland-pontiac-4', seat });
    }

    // Rochester Hills: District/Ward/omitted-district forms seat cleanly
    for (const seat of [
      'City of Rochester Hills, Precinct 13',
      'Rochester Hills, Precinct 13',
      'City of Rochester Hills, Ward 3, Precinct 13',
    ]) {
      expect(
        matchPartyOffice({
          officeTitle: 'Precinct Delegate',
          seat,
          unitName: oaklandDem.name,
          unitOffices: forUnit(oaklandDem.source_key),
          records,
        }),
      ).toEqual({ slug: 'mi-oakland-rh-13', seat });
    }

    // Novi: explicit City vs Township resolve cleanly; classless Novi Precinct 1 is refused
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Novi City, Precinct 1',
        unitName: oaklandDem.name,
        unitOffices: forUnit(oaklandDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-oakland-novi-city-1', seat: 'Novi City, Precinct 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Novi Township, Precinct 1',
        unitName: oaklandDem.name,
        unitOffices: forUnit(oaklandDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-oakland-novi-twp-1', seat: 'Novi Township, Precinct 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Novi, Precinct 1',
        unitName: oaklandDem.name,
        unitOffices: forUnit(oaklandDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // DeWitt: "DeWitt" matches ArcGIS "De Witt" for explicit City and Charter Twp; classless refused
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'DeWitt City Precinct 1',
        unitName: clintonDem.name,
        unitOffices: forUnit(clintonDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-clinton-dewitt-city-1', seat: 'DeWitt City Precinct 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'DeWitt Charter Twp Precinct 2',
        unitName: clintonDem.name,
        unitOffices: forUnit(clintonDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-clinton-dewitt-twp-2', seat: 'DeWitt Charter Twp Precinct 2' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'DeWitt Precinct 1',
        unitName: clintonDem.name,
        unitOffices: forUnit(clintonDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Muskegon: City of Muskegon Precinct 3 resolves Ward 2 Precinct 3; Twp resolves Twp; classless refused
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Muskegon City Precinct 3',
        unitName: muskegonDem.name,
        unitOffices: forUnit(muskegonDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-muskegon-city-3', seat: 'Muskegon City Precinct 3' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Muskegon Charter Twp Precinct 3',
        unitName: muskegonDem.name,
        unitOffices: forUnit(muskegonDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-muskegon-twp-3', seat: 'Muskegon Charter Twp Precinct 3' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Muskegon Precinct 3',
        unitName: muskegonDem.name,
        unitOffices: forUnit(muskegonDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Bay City: Ward 3 Pct 1 & Ward 3 resolve cleanly; wardless Bay City Precinct 1 is refused;
    // explicit Ward 2 Precinct 1 NEVER collapses onto Ward 1 or Ward 3!
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Bay City Ward 3 Pct 1',
        unitName: bayDem.name,
        unitOffices: forUnit(bayDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-bay-city-w3-1', seat: 'Bay City Ward 3 Pct 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Bay City Ward 3',
        unitName: bayDem.name,
        unitOffices: forUnit(bayDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-bay-city-w3-1', seat: 'Bay City Ward 3' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Bay City Precinct 1',
        unitName: bayDem.name,
        unitOffices: forUnit(bayDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Bay City Ward 2 Pct 1',
        unitName: bayDem.name,
        unitOffices: forUnit(bayDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Detroit: explicit Ward 7 Precinct 251 matches wardless ArcGIS City of Detroit, Precinct 251
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Delegate',
        seat: 'Detroit City Ward 7 Precinct 251',
        unitName: wayneDem.name,
        unitOffices: forUnit(wayneDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'mi-wayne-detroit-251', seat: 'Detroit City Ward 7 Precinct 251' });

    // Multi-delegate seating on precinct:MI: (not tiger:vtd:): multiple delegates elected to the
    // SAME 2026 precinct office all seat onto that placeholder party office without 1-seat collision.
    const oaklandUnits = [
      {
        source_key: oaklandDem.source_key,
        kind: 'party' as const,
        name: oaklandDem.name,
        state: 'MI',
        census_id: null,
        parent_key: null,
        population: null,
        website: null,
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: null,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
    ];
    const oaklandOffices = forUnit(oaklandDem.source_key);
    const placed = placeDirectoryRows({
      rows: [
        holderFrom({
          directory: 'mi-oakland-democratic-delegates',
          unit: {
            state: 'MI',
            kind: null,
            name: 'Oakland County Democratic Party',
            county: 'Oakland County',
          },
          officeTitle: 'Precinct Delegate',
          seat: 'City of Pontiac, Precinct 4',
          holder: syntheticHolder('Alex Mercer', 'Alex', 'Mercer'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://elections.oaklandcountymi.gov/test',
          quote: 'City of Pontiac, Precinct 4 … Alex Mercer',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'mi-oakland-democratic-delegates',
          unit: {
            state: 'MI',
            kind: null,
            name: 'Oakland County Democratic Party',
            county: 'Oakland County',
          },
          officeTitle: 'Precinct Delegate',
          seat: 'City of Pontiac, Precinct 4',
          holder: syntheticHolder('Jordan Vance', 'Jordan', 'Vance'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://elections.oaklandcountymi.gov/test',
          quote: 'City of Pontiac, Precinct 4 … Jordan Vance',
          readOn: TODAY,
        }),
      ],
      units: oaklandUnits,
      offices: oaklandOffices,
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['mi-oakland-pontiac-4', 'Alex Mercer'],
      ['mi-oakland-pontiac-4', 'Jordan Vance'],
    ]);
  });

  it('matches Indiana 2026 Roman numeral precincts without misclassifying alphabetical letter I precincts', () => {
    const lagrangeRep: DirectoryUnitRef = {
      source_key: 'party:IN:18087:republican',
      kind: 'party',
      name: 'LaGrange County Republican Party',
      state: 'IN',
    };
    const allenDem: DirectoryUnitRef = {
      source_key: 'party:IN:18003:democratic',
      kind: 'party',
      name: 'Allen County Democratic Party',
      state: 'IN',
    };
    const rawOffices = [
      rowOffice('in-lagrange-bloomfield-1', {
        jurisdiction_key: lagrangeRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:IN:18087:1808700010',
        title: 'LaGrange County Republican Party Precinct Committeeman, Precinct BLOOMFIELD I',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('in-lagrange-bloomfield-2', {
        jurisdiction_key: lagrangeRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:IN:18087:1808700020',
        title: 'LaGrange County Republican Party Precinct Committeeman, Precinct BLOOMFIELD II',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('in-lagrange-bloomfield-3', {
        jurisdiction_key: lagrangeRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:IN:18087:1808700030',
        title: 'LaGrange County Republican Party Precinct Committeeman, Precinct BLOOMFIELD III',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('in-allen-aboite-i', {
        jurisdiction_key: allenDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:IN:18003:1800300090',
        title: 'Allen County Democratic Party Precinct Committeeman, Precinct ABOITE I',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('in-allen-aboite-j', {
        jurisdiction_key: allenDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:IN:18003:1800300100',
        title: 'Allen County Democratic Party Precinct Committeeman, Precinct ABOITE J',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
    ];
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
    const forUnit = (uk: string) =>
      rawOffices.filter((o) => o.jurisdiction_key === uk).map(bodyOfficeOf);

    // Roman numeral sibling set (I, II, III) matches Arabic 1, 2, 3.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Bloomfield 1',
        unitName: lagrangeRep.name,
        unitOffices: forUnit(lagrangeRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'in-lagrange-bloomfield-1', seat: 'Bloomfield 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Bloomfield 3',
        unitName: lagrangeRep.name,
        unitOffices: forUnit(lagrangeRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'in-lagrange-bloomfield-3', seat: 'Bloomfield 3' });

    // Alphabetical letter precinct (`ABOITE I`, `ABOITE J` with no `ABOITE II`) must NOT match `Aboite 1`.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Aboite 1',
        unitName: allenDem.name,
        unitOffices: forUnit(allenDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Aboite I',
        unitName: allenDem.name,
        unitOffices: forUnit(allenDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'in-allen-aboite-i', seat: 'Aboite I' });
  });

  it('routes New York town council/board/trustee titles to city-council and only Supervisor titles to township-board', () => {
    for (const title of [
      'Supervisor',
      'Town Supervisor',
      'Minden Town Supervisor',
      'Supervisor, Town of Avoca',
    ]) {
      expect(isTownSupervisorTitle(title)).toBe(true);
    }

    for (const title of [
      'Council Member',
      'Town Councilmember',
      'Councilman',
      'Councilwoman',
      'Councilperson',
      'Town Board Member',
      'Board Member',
      'Trustee',
      'Town Trustee',
      'Deputy Supervisor',
      'Highway Supervisor',
      'Supervisor of Elections',
      null,
    ]) {
      expect(isTownSupervisorTitle(title)).toBe(false);
    }

    const nyTownOffices = [
      { officeTypeId: 'township-board' },
      { officeTypeId: 'city-council' },
      { officeTypeId: 'township-officer' },
    ];
    expect(townshipBodyOfficeTypes(nyTownOffices, 'Supervisor')).toEqual(['township-board']);
    expect(townshipBodyOfficeTypes(nyTownOffices, 'Town Supervisor')).toEqual(['township-board']);
    for (const councilTitle of [
      'Council Member',
      'Town Councilmember',
      'Councilman',
      'Councilperson',
      'Town Board Member',
      'Board Member',
      'Trustee',
      null,
    ]) {
      expect(townshipBodyOfficeTypes(nyTownOffices, councilTitle)).toEqual(['city-council']);
    }

    // Non-NY townships without a city-council office stay on township-board.
    expect(townshipBodyOfficeTypes([{ officeTypeId: 'township-board' }], 'Board Member')).toEqual([
      'township-board',
    ]);

    // Role classification on NY towns keeps council/board/trustee and supervisor as members while
    // rejecting Deputy Supervisor and row officers.
    for (const title of [
      'Supervisor',
      'Town Supervisor',
      'Council Member',
      'Councilman',
      'Councilperson',
      'Town Board Member',
      'Board Member',
      'Trustee',
    ]) {
      expect(
        classifyDirectoryRole(
          { office_title: title, body_name: 'Town Board', role: null },
          'township',
          'NY',
        ),
      ).toBe('member');
    }
    expect(
      classifyDirectoryRole(
        { office_title: 'Deputy Supervisor', body_name: 'Town Board', role: null },
        'township',
        'NY',
      ),
    ).toBeNull();
  });

  it('routes Indiana and Missouri township Trustees to township-officer and Township Board Members to township-board without affecting Ohio townships', () => {
    for (const state of ['IN', 'MO'] as const) {
      for (const trusteeTitle of [
        'Trustee',
        'Township Trustee',
        'Washington Township Trustee',
        'Trustee and Treasurer',
        'Township Trustee and Treasurer',
        'Trustee/Treasurer',
        'Trustee - Treasurer',
      ]) {
        expect(
          classifyDirectoryRole(
            { office_title: trusteeTitle, body_name: null, role: null },
            'township',
            state,
          ),
        ).toBeNull();
        expect(
          classifyDirectoryRole(
            { office_title: trusteeTitle, body_name: 'Township Board', role: null },
            'township',
            state,
          ),
        ).toBeNull();
      }

      for (const boardTitle of [
        'Board Member',
        'Township Board Member',
        'Advisory Board Member',
        'Township Advisory Board Member',
        'Township Board',
        'Washington Township Board Member',
      ]) {
        expect(
          classifyDirectoryRole(
            { office_title: boardTitle, body_name: null, role: null },
            'township',
            state,
          ),
        ).toBe('member');
        expect(
          classifyDirectoryRole(
            { office_title: boardTitle, body_name: 'Township Board', role: null },
            'township',
            state,
          ),
        ).toBe('member');
      }

      // Generic member/officer titles under body_name Township Board count as board members,
      // while Township Clerk, Deputy Trustee, and Road/Hwy Commissioner never route to the board.
      expect(
        classifyDirectoryRole(
          { office_title: 'Member', body_name: 'Township Board', role: null },
          'township',
          state,
        ),
      ).toBe('member');
      expect(
        classifyDirectoryRole(
          { office_title: 'Township Clerk', body_name: 'Township Board', role: null },
          'township',
          state,
        ),
      ).toBeNull();
      expect(
        classifyDirectoryRole(
          { office_title: 'Deputy Trustee', body_name: null, role: null },
          'township',
          state,
        ),
      ).toBeNull();
      expect(
        classifyDirectoryRole(
          { office_title: 'Road Commissioner', body_name: null, role: null },
          'township',
          state,
        ),
      ).toBeNull();
      expect(
        classifyDirectoryRole(
          { office_title: 'HWY COMMISSIONER', body_name: null, role: null },
          'township',
          state,
        ),
      ).toBeNull();
    }

    // Ohio township Trustees remain governing-body members.
    expect(
      classifyDirectoryRole(
        { office_title: 'Trustee', body_name: null, role: null },
        'township',
        'OH',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'Township Trustee', body_name: null, role: null },
        'township',
        'OH',
      ),
    ).toBe('member');

    // Canonical row-officer matching binds IN/MO Trustee to the 1-seat township-officer without
    // changing Tennessee County Trustee (`county-treasurer`).
    expect(canonicalRowOfficerFamily('Trustee', 'county-treasurer')).toBe('treasurer');
    expect(canonicalRowOfficerFamily('County Trustee', 'county-treasurer')).toBe('treasurer');
    expect(canonicalRowOfficerFamily('Trustee', 'township-officer')).toBe('township_trustee');
    expect(canonicalRowOfficerFamily('Trustee and Treasurer', 'township-officer')).toBe(
      'township_trustee',
    );

    const inOffices: readonly BodyOffice[] = [
      {
        slug: 'in-hamilton-washington-trustee',
        jurisdictionKey: 'census:180001',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'in-hamilton-washington-board',
        jurisdictionKey: 'census:180001',
        officeTypeId: 'township-board',
        seats: 3,
        label: null,
      },
    ];
    const inRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'in-hamilton-washington-trustee',
        { title: 'Washington township Trustee', placeholder: false },
      ],
      ['in-hamilton-washington-board', { title: 'Washington township Board', placeholder: false }],
    ]);
    for (const title of ['Trustee', 'Township Trustee', 'Washington Township Trustee']) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle: title,
          seat: null,
          unitName: 'Washington township',
          unitOffices: inOffices,
          records: inRecords,
        }),
      ).toEqual({ slug: 'in-hamilton-washington-trustee', seat: null });
    }

    const moOffices: readonly BodyOffice[] = [
      {
        slug: 'mo-bates-boone-trustee',
        jurisdictionKey: 'census:290001',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'mo-bates-boone-clerk',
        jurisdictionKey: 'census:290001',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'mo-bates-boone-board',
        jurisdictionKey: 'census:290001',
        officeTypeId: 'township-board',
        seats: 2,
        label: null,
      },
    ];
    const moRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'mo-bates-boone-trustee',
        { title: 'Boone township Trustee and Treasurer', placeholder: false },
      ],
      ['mo-bates-boone-clerk', { title: 'Boone township Clerk', placeholder: false }],
      ['mo-bates-boone-board', { title: 'Boone township Board Members', placeholder: false }],
    ]);
    for (const title of [
      'Trustee',
      'Township Trustee',
      'Trustee and Treasurer',
      'Trustee/Treasurer',
    ]) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle: title,
          seat: null,
          unitName: 'Boone township',
          unitOffices: moOffices,
          records: moRecords,
        }),
      ).toEqual({ slug: 'mo-bates-boone-trustee', seat: null });
    }
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Township Clerk',
        seat: null,
        unitName: 'Boone township',
        unitOffices: moOffices,
        records: moRecords,
      }),
    ).toEqual({ slug: 'mo-bates-boone-clerk', seat: null });
  });

  it('allows only true chair titles onto county party chair offices and rejects other officers', () => {
    const positiveTitles = [
      'Chair',
      'Chairman',
      'Chairwoman',
      'Chairperson',
      'County Chair',
      'County Chairman',
      'County Chairperson',
      'County Party Chair',
      'Party Chair',
      'County Central Committee Chair',
      'County Executive Committee Chair',
      'Democratic County Chair',
      'Chair, County Central Committee',
      'Chair of the County Democratic Party',
    ];
    for (const title of positiveTitles) {
      expect(isPartyChairTitle(title), `expected true for ${title}`).toBe(true);
    }

    const negativeTitles = [
      'Vice Chair',
      'Vice-Chair',
      '1st Vice Chair',
      'County Party Vice Chair',
      'Co-Chair',
      'Co Chair',
      'Cochair',
      'County Co-Chair',
      'Secretary',
      'Recording Secretary',
      'Treasurer',
      'Assistant Treasurer',
      'Finance Chair',
      'Immediate Past Chair',
      'Past Chair',
      'Honorary Chair',
      'Chair Emeritus',
      'Deputy Chair',
      'Associate Chair',
      'Assistant Chair',
      'Acting Chair',
      'Interim Chair',
      'Committee Chair',
      'Chair of the Finance Committee',
      'Chair, Hospitality Committee',
    ];
    for (const title of negativeTitles) {
      expect(isPartyChairTitle(title), `expected false for ${title}`).toBe(false);
    }

    const ilAdamsUnit = {
      source_key: 'party:IL:17001:democratic',
      kind: 'party' as const,
      name: 'Adams County Democratic Party',
      state: 'IL',
      census_id: null,
      parent_key: 'tiger:county:17001',
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const ilAdamsChairOffice = rowOffice('il-adams-county-democratic-party-county-chair', {
      jurisdiction_key: ilAdamsUnit.source_key,
      office_type_id: 'party-committee',
      title: 'Adams County Democratic Party County Chair',
      seats: 1,
      partisan: true,
      placeholder: false,
      district_key: 'county_approx:party:IL:17001:democratic',
    });
    const ilAdamsPrecinctOffice = rowOffice(
      'il-adams-county-democratic-party-precinct-committeeperson',
      {
        jurisdiction_key: ilAdamsUnit.source_key,
        office_type_id: 'party-precinct-committee',
        title: 'Adams County Democratic Party Precinct Committeeperson',
        seats: 1,
        partisan: true,
        placeholder: false,
        district_key: 'county_approx:party:IL:17001:democratic',
      },
    );
    const idGenericOfficerUnit = {
      source_key: 'party:ID:16001:democratic',
      kind: 'party' as const,
      name: 'Ada County Democratic Party',
      state: 'ID',
      county: 'Ada County',
    };
    const idGenericOfficerOffice = rowOffice('id-ada-democratic-party-officer', {
      jurisdiction_key: idGenericOfficerUnit.source_key,
      office_type_id: 'party-committee',
      title: 'Ada County Democratic Party Officer',
      seats: 1,
      partisan: true,
      placeholder: true,
      district_key: 'county_approx:party:ID:16001:democratic',
    });

    const records = new Map([
      [ilAdamsChairOffice.slug, ilAdamsChairOffice],
      [ilAdamsPrecinctOffice.slug, ilAdamsPrecinctOffice],
      [idGenericOfficerOffice.slug, idGenericOfficerOffice],
    ]);
    const ilUnitOffices = [ilAdamsChairOffice, ilAdamsPrecinctOffice].map(bodyOfficeOf);
    const idUnitOffices = [idGenericOfficerOffice].map(bodyOfficeOf);

    for (const title of ['Chair', 'County Chair', 'County Party Chair']) {
      expect(
        matchPartyOffice({
          officeTitle: title,
          seat: null,
          unitName: ilAdamsUnit.name,
          unitOffices: ilUnitOffices,
          records,
        }),
        `expected chair placement for ${title}`,
      ).toEqual({ slug: ilAdamsChairOffice.slug, seat: null });
    }

    for (const title of [
      'Vice Chair',
      'Co-Chair',
      'Secretary',
      'Treasurer',
      'Finance Chair',
      'Immediate Past Chair',
      'County Central Committee Vice Chair',
      'County Central Committee Finance Chair',
      'County Central Committee Immediate Past Chair',
    ]) {
      const placed = matchPartyOffice({
        officeTitle: title,
        seat: null,
        unitName: ilAdamsUnit.name,
        unitOffices: ilUnitOffices,
        records,
      });
      expect(placed === null || 'listed' in placed, `expected rejection for ${title}`).toBe(true);
    }

    // A non-chair county party committee office still accepts non-chair officers.
    expect(
      matchPartyOffice({
        officeTitle: 'Vice Chair',
        seat: null,
        unitName: idGenericOfficerUnit.name,
        unitOffices: idUnitOffices,
        records,
      }),
    ).toEqual({ slug: idGenericOfficerOffice.slug, seat: null });

    // End-to-end IL party book rows: only the chair lands on the single chair office (no 4-way clash).
    const placedRows = placeDirectoryRows({
      units: [ilAdamsUnit],
      offices: ilUnitOffices,
      records,
      outcomes: { 'il-sbe-officials': 'ok' },
      rows: [
        holderFrom({
          directory: 'il-sbe-officials',
          unit: {
            state: 'IL',
            name: 'Adams County Democratic Party',
            kind: null,
            county: 'Adams County',
          },
          officeTitle: 'County Party Chair',
          holder: syntheticHolder('Laura Bennett', 'Laura', 'Bennett'),
          party: 'Democratic',
          sourceUrl:
            'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf',
          quote: 'Adams County Democratic Party | County Party Chair | Laura Bennett',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'il-sbe-officials',
          unit: {
            state: 'IL',
            name: 'Adams County Democratic Party',
            kind: null,
            county: 'Adams County',
          },
          officeTitle: 'Vice Chair',
          holder: syntheticHolder('Marcus Vance', 'Marcus', 'Vance'),
          party: 'Democratic',
          sourceUrl:
            'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf',
          quote: 'Adams County Democratic Party | Vice Chair | Marcus Vance',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'il-sbe-officials',
          unit: {
            state: 'IL',
            name: 'Adams County Democratic Party',
            kind: null,
            county: 'Adams County',
          },
          officeTitle: 'Secretary',
          holder: syntheticHolder('Claire Dawson', 'Claire', 'Dawson'),
          party: 'Democratic',
          sourceUrl:
            'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf',
          quote: 'Adams County Democratic Party | Secretary | Claire Dawson',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'il-sbe-officials',
          unit: {
            state: 'IL',
            name: 'Adams County Democratic Party',
            kind: null,
            county: 'Adams County',
          },
          officeTitle: 'Treasurer',
          holder: syntheticHolder('Samuel Ortega', 'Samuel', 'Ortega'),
          party: 'Democratic',
          sourceUrl:
            'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf',
          quote: 'Adams County Democratic Party | Treasurer | Samuel Ortega',
          readOn: TODAY,
        }),
      ],
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placedRows.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [ilAdamsChairOffice.slug, 'Laura Bennett'],
    ]);
    expect(placedRows.counts['no_office']).toBe(3);
  });

  it('cleans NJ doubled municipal words and matches numbered NJ fire districts across municipal-kind variants within county scope', () => {
    expect(directoryPlaceKey('Harding Twp. Township')).toBe(directoryPlaceKey('Harding township'));
    expect(directoryPlaceKey('Glen Ridge Borough Township')).toBe(
      directoryPlaceKey('Glen Ridge borough'),
    );
    expect(directoryPlaceKey('South Orange Village Township')).toBe(
      directoryPlaceKey('South Orange village'),
    );

    const njUnits: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:340001',
        kind: 'township',
        name: 'Harding township',
        state: 'NJ',
        county: 'Morris County',
      },
      {
        source_key: 'census:340002',
        kind: 'city',
        name: 'Glen Ridge borough',
        state: 'NJ',
        county: 'Essex County',
      },
      {
        source_key: 'census:340101',
        kind: 'special_district',
        name: 'Woodbridge Township Fire District No. 1',
        state: 'NJ',
        county: 'Middlesex County',
      },
      {
        source_key: 'census:340102',
        kind: 'special_district',
        name: 'Woodbridge Township Fire District No. 2',
        state: 'NJ',
        county: 'Middlesex County',
      },
      {
        source_key: 'census:340103',
        kind: 'special_district',
        name: 'Franklin Township FD No. 1',
        state: 'NJ',
        county: 'Somerset County',
      },
      {
        source_key: 'census:340104',
        kind: 'special_district',
        name: 'Franklin Township FD No. 1',
        state: 'NJ',
        county: 'Gloucester County',
      },
    ];

    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Harding Twp. Township',
          unit_kind: 'township',
          unit_county: 'Morris',
        },
        njUnits,
      ),
    ).toBe('census:340001');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Glen Ridge Borough Township',
          unit_kind: 'borough',
          unit_county: 'Essex',
        },
        njUnits,
      ),
    ).toBe('census:340002');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Woodbridge Fire District No. 1',
          unit_kind: 'special_district',
          unit_county: 'Middlesex',
        },
        njUnits,
      ),
    ).toBe('census:340101');
    // Different district numbers never cross-match.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Woodbridge Fire District No. 9',
          unit_kind: 'special_district',
          unit_county: 'Middlesex',
        },
        njUnits,
      ),
    ).toBeNull();
    // Same-named fire districts in different counties disambiguate cleanly by county and fail closed without county.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Franklin Fire District No. 1',
          unit_kind: 'special_district',
          unit_county: 'Somerset',
        },
        njUnits,
      ),
    ).toBe('census:340103');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Franklin Fire District No. 1',
          unit_kind: 'special_district',
          unit_county: 'Gloucester',
        },
        njUnits,
      ),
    ).toBe('census:340104');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Franklin Fire District No. 1',
          unit_kind: 'special_district',
        },
        njUnits,
      ),
    ).toBeNull();
  });

  it('matches Texas/statewide justices of the peace and enforces narrow unsized multi-seat officer limits', () => {
    const txJpOffice = bodyOfficeOf({
      slug: 'tx-harris-county-justice-of-the-peace',
      jurisdiction_key: 'county:48201',
      office_type_id: 'trial-judge',
      seats: 1,
      title: 'Harris County Justice of the Peace',
      district_key: 'tiger:county:48201',
    });
    const msJpOffice = bodyOfficeOf({
      slug: 'ms-adams-county-justice-court-judge',
      jurisdiction_key: 'county:28001',
      office_type_id: 'justice-of-the-peace',
      seats: 2,
      title: 'Adams County Justice Court Judge',
      district_key: 'tiger:county:28001',
    });
    const nvJpOffice = bodyOfficeOf({
      slug: 'nv-clark-county-justice-of-the-peace',
      jurisdiction_key: 'county:32003',
      office_type_id: 'justice-of-the-peace',
      seats: 1,
      title: 'Clark County Justice of the Peace',
      district_key: 'tiger:county:32003',
    });
    const records = new Map<string, DirectoryOfficeRecord>([
      [txJpOffice.slug, { title: 'Harris County Justice of the Peace', placeholder: true }],
      [msJpOffice.slug, { title: 'Adams County Justice Court Judge', placeholder: false }],
      [
        nvJpOffice.slug,
        { title: 'Clark County Justice of the Peace', placeholder: false, seat_count_known: false },
      ],
    ]);

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice of the Peace',
        seat: 'Precinct 1, Place 1',
        unitName: 'Harris County',
        unitOffices: [txJpOffice],
        records,
      }),
    ).toEqual({ slug: txJpOffice.slug, seat: 'Precinct 1, Place 1' });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice Court Judge',
        seat: 'District 1',
        unitName: 'Adams County',
        unitOffices: [msJpOffice],
        records,
      }),
    ).toEqual({ slug: msJpOffice.slug, seat: null });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice of the Peace',
        seat: 'Department 3',
        unitName: 'Clark County',
        unitOffices: [nvJpOffice],
        records,
      }),
    ).toEqual({ slug: nvJpOffice.slug, seat: 'Department 3' });

    // Unsized multi-seat limits apply ONLY to constables (15), justices of the peace (16), and
    // town/village justices (2) — never broadly to mayors, clerks, sheriffs, or superintendents.
    expect(
      unsizedMultiSeatOfficerLimit('county-row-other', 'Harris County Constable', 'Harris County'),
    ).toBe(15);
    expect(
      unsizedMultiSeatOfficerLimit(
        'trial-judge',
        'Harris County Justice of the Peace',
        'Harris County',
      ),
    ).toBe(16);
    expect(
      unsizedMultiSeatOfficerLimit(
        'justice-of-the-peace',
        'Adams County Justice Court Judge',
        'Adams County',
      ),
    ).toBe(16);
    expect(
      unsizedMultiSeatOfficerLimit(
        'trial-judge',
        'Village Justice of Fredonia village',
        'Fredonia village',
      ),
    ).toBe(2);
    expect(
      unsizedMultiSeatOfficerLimit('mayor', 'Mayor of Franklin city', 'Franklin city'),
    ).toBeNull();
    expect(
      unsizedMultiSeatOfficerLimit('county-clerk', 'Pulaski County Clerk', 'Pulaski County'),
    ).toBeNull();
    expect(
      unsizedMultiSeatOfficerLimit(
        'school-superintendent',
        'Alameda County Superintendent of Schools',
        'Alameda County',
      ),
    ).toBeNull();
    expect(
      unsizedMultiSeatOfficerLimit('sheriff', 'Harris County Sheriff', 'Harris County'),
    ).toBeNull();
  });

  it('routes NY County Judge away from County Executive and matches NY town/village justices, county judges, and city judges while refusing acting, associate, clerk, appointed, and Supreme Court titles', () => {
    // New York County Judge is a trial judge, never the County Executive; TX/AR/KY stay executive.
    expect(
      classifyDirectoryRole(
        { office_title: 'County Judge', body_name: null, role: null },
        'county',
        'NY',
      ),
    ).toBeNull();
    expect(
      classifyDirectoryRole(
        { office_title: 'County Judge', body_name: null, role: null },
        'county',
        'TX',
      ),
    ).toBe('executive');
    expect(
      classifyDirectoryRole(
        { office_title: 'County Judge-Executive', body_name: null, role: null },
        'county',
        'KY',
      ),
    ).toBe('executive');
    expect(
      classifyDirectoryRole(
        { office_title: 'County Executive', body_name: null, role: null },
        'county',
        'NY',
      ),
    ).toBe('executive');

    const countyExec = bodyOfficeOf({
      slug: 'ny-monroe-county-executive',
      jurisdiction_key: 'county:36055',
      office_type_id: 'county-executive',
      seats: 1,
      title: 'Monroe County Executive',
      district_key: 'tiger:county:36055',
    });
    const countyJudge = bodyOfficeOf({
      slug: 'ny-monroe-county-court-judge',
      jurisdiction_key: 'county:36055',
      office_type_id: 'trial-judge',
      seats: 6,
      title: 'Monroe County Court Judge',
      district_key: 'tiger:county:36055',
    });
    const familyJudge = bodyOfficeOf({
      slug: 'ny-monroe-county-family-court-judge',
      jurisdiction_key: 'county:36055',
      office_type_id: 'trial-judge',
      seats: 6,
      title: 'Monroe County Family Court Judge',
      district_key: 'tiger:county:36055',
    });
    const townJustice = bodyOfficeOf({
      slug: 'ny-town-justice-of-ellington-town',
      jurisdiction_key: 'census:139368',
      office_type_id: 'trial-judge',
      seats: 2,
      title: 'Town Justice of Ellington town',
      district_key: 'tiger:cousub:3601324042',
    });
    const villageJustice = bodyOfficeOf({
      slug: 'ny-village-justice-of-fredonia-village',
      jurisdiction_key: 'census:139999',
      office_type_id: 'trial-judge',
      seats: 1,
      title: 'Village Justice of Fredonia village',
      district_key: 'tiger:place:3627419',
    });
    const cityJudge = bodyOfficeOf({
      slug: 'ny-city-court-judge-of-troy-city',
      jurisdiction_key: 'census:140001',
      office_type_id: 'trial-judge',
      seats: 2,
      title: 'City Court Judge of Troy city',
      district_key: 'tiger:place:3675484',
    });
    const partTimeCityJudge = bodyOfficeOf({
      slug: 'ny-part-time-city-court-judge-of-troy-city',
      jurisdiction_key: 'census:140001',
      office_type_id: 'trial-judge',
      seats: 1,
      title: 'Part-Time City Court Judge of Troy city',
      district_key: 'tiger:place:3675484',
    });
    const records = new Map<string, DirectoryOfficeRecord>([
      [countyExec.slug, { title: 'Monroe County Executive', placeholder: false }],
      [countyJudge.slug, { title: 'Monroe County Court Judge', placeholder: false }],
      [familyJudge.slug, { title: 'Monroe County Family Court Judge', placeholder: false }],
      [townJustice.slug, { title: 'Town Justice of Ellington town', placeholder: false }],
      [villageJustice.slug, { title: 'Village Justice of Fredonia village', placeholder: false }],
      [cityJudge.slug, { title: 'City Court Judge of Troy city', placeholder: false }],
      [
        partTimeCityJudge.slug,
        { title: 'Part-Time City Court Judge of Troy city', placeholder: false },
      ],
    ]);

    // County Judge / County Court Judge lands ONLY on Monroe County Court Judge.
    for (const title of ['County Judge', 'County Court Judge', 'Monroe County Judge']) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle: title,
          seat: null,
          unitName: 'Monroe County',
          unitOffices: [countyExec, countyJudge, familyJudge],
          records,
        }),
      ).toEqual({ slug: countyJudge.slug, seat: null });
    }

    // Town Justice and bare Justice on a town point ONLY at the town's justice office.
    for (const title of ['Town Justice', 'Ellington Town Justice', 'Justice']) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle: title,
          seat: null,
          unitName: 'Ellington town',
          unitOffices: [townJustice],
          records,
        }),
      ).toEqual({ slug: townJustice.slug, seat: null });
    }
    // Bare "Justice" on a county never lands on County Court Judge.
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice',
        seat: null,
        unitName: 'Monroe County',
        unitOffices: [countyExec, countyJudge, familyJudge],
        records,
      }),
    ).toBeNull();

    // Village Justice lands on the village's court office (not town justice).
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Village Justice',
        seat: null,
        unitName: 'Fredonia village',
        unitOffices: [villageJustice],
        records,
      }),
    ).toEqual({ slug: villageJustice.slug, seat: null });

    // City Court Judge lands on the elected full-time city court judge office, never part-time or appointed.
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'City Court Judge',
        seat: null,
        unitName: 'Troy city',
        unitOffices: [cityJudge, partTimeCityJudge],
        records,
      }),
    ).toEqual({ slug: cityJudge.slug, seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'City Court Judge',
        seat: null,
        unitName: 'Troy city',
        unitOffices: [cityJudge],
        records,
        holderName: 'Jordan Mercer (Appointed)',
      }),
    ).toBeNull();

    // Acting, associate, clerk, Justice Court, and Supreme Court titles are strictly refused.
    for (const bad of [
      { officeTitle: 'Acting Town Justice', holderName: 'Riley Ellis', role: null },
      { officeTitle: 'Associate Town Justice', holderName: 'Riley Ellis', role: null },
      { officeTitle: 'Town Justice Clerk', holderName: 'Riley Ellis', role: null },
      { officeTitle: 'Justice Court Clerk', holderName: 'Riley Ellis', role: null },
      { officeTitle: 'Justice Court', holderName: 'Riley Ellis', role: null },
      { officeTitle: 'Supreme Court Justice', holderName: 'Riley Ellis', role: null },
      { officeTitle: 'Town Justice', holderName: 'Riley Ellis (ACTING)', role: null },
      { officeTitle: 'Town Justice', holderName: 'Riley Ellis', role: 'Acting' },
    ]) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle: bad.officeTitle,
          seat: null,
          unitName: 'Ellington town',
          unitOffices: [townJustice],
          records,
          holderName: bad.holderName,
          role: bad.role,
        }),
      ).toBeNull();
    }
  });

  it('routes Connecticut multi-seat elected town boards cleanly via canonical row-officer families without collisions', () => {
    const unitOffices: BodyOffice[] = [
      {
        slug: 'ct-ashford-pz',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 9,
      },
      {
        slug: 'ct-ashford-zba',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 5,
      },
      {
        slug: 'ct-ashford-lib',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 6,
      },
      {
        slug: 'ct-ashford-pf',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 5,
      },
      {
        slug: 'ct-ashford-sw',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 6,
      },
      {
        slug: 'ct-ashford-bof',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 6,
      },
      {
        slug: 'ct-ashford-baa',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-officer',
        label: null,
        seats: 3,
      },
      {
        slug: 'ct-ashford-sel',
        jurisdictionKey: 'census:090001',
        officeTypeId: 'township-board',
        label: null,
        seats: 2,
      },
    ];
    const records = new Map<string, DirectoryOfficeRecord>([
      [
        'ct-ashford-pz',
        { title: 'Planning and zoning commission member, Ashford town', placeholder: false },
      ],
      [
        'ct-ashford-zba',
        { title: 'Zoning board of appeals member, Ashford town', placeholder: false },
      ],
      ['ct-ashford-lib', { title: 'Library board member, Ashford town', placeholder: false }],
      [
        'ct-ashford-pf',
        { title: 'Police and fire commission member, Ashford town', placeholder: false },
      ],
      [
        'ct-ashford-sw',
        { title: 'Sewer and water commission member, Ashford town', placeholder: false },
      ],
      ['ct-ashford-bof', { title: 'Board of finance member, Ashford town', placeholder: false }],
      [
        'ct-ashford-baa',
        { title: 'Board of assessment appeals member, Ashford town', placeholder: false },
      ],
      ['ct-ashford-sel', { title: 'Selectman, Ashford town', placeholder: false }],
    ]);

    const cases: readonly [string, string, string][] = [
      ['Planning and Zoning Commission Member', 'Planning and Zoning Commission', 'ct-ashford-pz'],
      ['Zoning Commission Member', 'Zoning Commission', 'ct-ashford-pz'],
      ['Planning Commission Member', 'Planning Commission', 'ct-ashford-pz'],
      ['Zoning Board of Appeals Member', 'Zoning Board of Appeals', 'ct-ashford-zba'],
      ['Library Board Member', 'Library Board', 'ct-ashford-lib'],
      ['Library Trustee', 'Library Board', 'ct-ashford-lib'],
      ['Police and Fire Commission Member', 'Police and Fire Commission', 'ct-ashford-pf'],
      ['Sewer and Water Commission Member', 'Sewer and Water Commission', 'ct-ashford-sw'],
      [
        'Water Pollution Control Authority Member',
        'Water Pollution Control Authority',
        'ct-ashford-sw',
      ],
    ];

    for (const [officeTitle, bodyName, expectedSlug] of cases) {
      expect(
        classifyDirectoryRole(
          { office_title: officeTitle, body_name: bodyName, role: null },
          'township',
          'CT',
        ),
        officeTitle,
      ).toBeNull();
      expect(
        matchCanonicalRowOfficer({
          officeTitle,
          seat: null,
          unitName: 'Ashford town',
          unitOffices,
          records,
        }),
        officeTitle,
      ).toEqual({ slug: expectedSlug, seat: null });
    }
  });

  it('keeps Massachusetts park, cemetery, water, light, library, housing, conservation, and trust fund boards off the Select Board', () => {
    const nonGoverningCases: readonly {
      readonly office_title: string;
      readonly body_name: string | null;
    }[] = [
      { office_title: 'Park Commissioner', body_name: 'Park Commission' },
      { office_title: 'Cemetery Commissioner', body_name: 'Cemetery Commission' },
      { office_title: 'Water Commissioner', body_name: 'Water Commission' },
      { office_title: 'Sewer Commissioner', body_name: 'Water and Sewer Commission' },
      { office_title: 'Light Commissioner', body_name: 'Municipal Light Board' },
      { office_title: 'Electric Light Board Commissioner', body_name: 'Electric Light Board' },
      { office_title: 'Library Trustee', body_name: 'Library Trustees' },
      { office_title: 'Housing Authority Member', body_name: 'Housing Authority' },
      { office_title: 'Conservation Commissioner', body_name: 'Conservation Commission' },
      { office_title: 'Commissioner of Trust Funds', body_name: 'Commissioners of Trust Funds' },
      { office_title: 'Trust Fund Trustee', body_name: 'Trust Fund Commissioners' },
      { office_title: 'Recreation Commissioner', body_name: 'Recreation Commission' },
      { office_title: 'Board of Health Commissioner', body_name: 'Board of Health' },
      { office_title: 'Planning Board Member', body_name: 'Planning Board' },
      { office_title: 'Commissioner', body_name: null },
      { office_title: 'Trustee', body_name: null },
    ];
    for (const c of nonGoverningCases) {
      expect(
        classifyDirectoryRole({ ...c, role: null }, 'township', 'MA'),
        `${c.office_title} / ${c.body_name ?? ''}`,
      ).toBeNull();
      expect(
        classifyDirectoryRole({ ...c, role: null }, 'city', 'MA'),
        `city ${c.office_title}`,
      ).toBeNull();
    }

    for (const gov of [
      { office_title: 'Select Board Member', body_name: 'Select Board', kind: 'township' as const },
      { office_title: 'Selectman', body_name: 'Board of Selectmen', kind: 'township' as const },
      { office_title: 'Selectboard', body_name: null, kind: 'township' as const },
      { office_title: 'Town Councilor', body_name: 'Town Council', kind: 'township' as const },
      { office_title: 'City Councilor', body_name: 'City Council', kind: 'city' as const },
      { office_title: 'Alderman', body_name: 'Board of Aldermen', kind: 'city' as const },
    ]) {
      expect(
        classifyDirectoryRole(
          { office_title: gov.office_title, body_name: gov.body_name, role: null },
          gov.kind,
          'MA',
        ),
        gov.office_title,
      ).toBe('member');
    }

    // Full placement check: Park/Cemetery/Water/Light/Trust Fund rows must NEVER land on Acushnet's
    // Select Board and must NEVER write their small board size onto the Select Board.
    const acushnet = rowJurisdiction('census:250001', {
      name: 'Acushnet town',
      kind: 'township',
      state: 'MA',
    });
    const selectBoardOffice = rowOffice('ma-acushnet-town-select-board', {
      jurisdiction_key: acushnet.source_key,
      office_type_id: 'township-board',
      title: 'Acushnet town Select Board',
      seats: 5,
      body_size: 5,
    });
    const selectBoardBody = bodyOfficeOf(selectBoardOffice);
    const selectBoardRef = officeRef(selectBoardOffice.slug, {
      jurisdiction_key: acushnet.source_key,
      office_type_id: 'township-board',
      seats: 5,
      body_size: 5,
    });

    const rows = [
      holderFrom({
        directory: 'ma-town-boards',
        unit: { state: 'MA', name: 'Acushnet', kind: 'town', county: null },
        officeTitle: 'Select Board Member',
        bodyName: 'Select Board',
        holder: syntheticHolder('Alice Select', 'Alice', 'Select'),
        bodySize: 5,
        selection: 'elected',
        sourceUrl: 'https://www.acushnet.ma.us/select-board',
        quote: 'Acushnet | Select Board | Alice Select',
        readOn: TODAY,
      }),
      holderFrom({
        directory: 'ma-town-boards',
        unit: { state: 'MA', name: 'Acushnet', kind: 'town', county: null },
        officeTitle: 'Park Commissioner',
        bodyName: 'Park Commission',
        holder: syntheticHolder('Bob Park', 'Bob', 'Park'),
        bodySize: 3,
        selection: 'elected',
        sourceUrl: 'https://www.acushnet.ma.us/park-commission',
        quote: 'Acushnet | Park Commission | Bob Park',
        readOn: TODAY,
      }),
      holderFrom({
        directory: 'ma-town-boards',
        unit: { state: 'MA', name: 'Acushnet', kind: 'town', county: null },
        officeTitle: 'Cemetery Trustee',
        bodyName: 'Cemetery Commission',
        holder: syntheticHolder('Cara Cemetery', 'Cara', 'Cemetery'),
        bodySize: 3,
        selection: 'elected',
        sourceUrl: 'https://www.acushnet.ma.us/cemetery',
        quote: 'Acushnet | Cemetery Commission | Cara Cemetery',
        readOn: TODAY,
      }),
      holderFrom({
        directory: 'ma-town-boards',
        unit: { state: 'MA', name: 'Acushnet', kind: 'town', county: null },
        officeTitle: 'Commissioner',
        bodyName: 'Commissioners of Trust Funds',
        holder: syntheticHolder('Dana Trust', 'Dana', 'Trust'),
        bodySize: 3,
        selection: 'elected',
        sourceUrl: 'https://www.acushnet.ma.us/trust-funds',
        quote: 'Acushnet | Commissioners of Trust Funds | Dana Trust',
        readOn: TODAY,
      }),
    ];

    const placed = placeDirectoryRows({
      rows,
      units: [acushnet],
      offices: [selectBoardBody],
      refs: [selectBoardRef],
      records: new Map([[selectBoardOffice.slug, selectBoardOffice]]),
      checkedAt: CHECKED_AT,
      today: TODAY,
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [selectBoardOffice.slug, 'Alice Select'],
    ]);
    const bodySizeFacts = placed.facts.filter(
      (f) => f.key === selectBoardOffice.slug && f.field === 'body_size',
    );
    expect(bodySizeFacts.map((f) => f.value)).toEqual([5]);
  });

  it('routes Virginia Commissioner of the Revenue to county-assessor and never to county-commission or city-council', () => {
    for (const title of [
      'Commissioner of the Revenue',
      'Commissioner of Revenue',
      'County Commissioner of the Revenue',
      'City Commissioner of the Revenue',
    ]) {
      expect(
        classifyDirectoryRole({ office_title: title, body_name: null, role: null }, 'county', 'VA'),
        title,
      ).toBeNull();
      expect(
        classifyDirectoryRole({ office_title: title, body_name: null, role: null }, 'city', 'VA'),
        title,
      ).toBeNull();
      expect(canonicalRowOfficerFamily(title), title).toBe('assessor');
    }

    const countyUnit = 'census:176667';
    const countyBoard = rowOffice('va-albemarle-board-of-supervisors', {
      jurisdiction_key: countyUnit,
      office_type_id: 'county-commission',
      title: 'Albemarle County Board of Supervisors',
      seats: 6,
      placeholder: false,
    });
    const countyRevenue = rowOffice('va-albemarle-commissioner-of-the-revenue', {
      jurisdiction_key: countyUnit,
      office_type_id: 'county-assessor',
      title: 'Albemarle County Commissioner of the Revenue',
      seats: 1,
      placeholder: false,
    });
    const cityUnit = 'census:176787';
    const cityCouncil = rowOffice('va-roanoke-city-council', {
      jurisdiction_key: cityUnit,
      office_type_id: 'city-council',
      title: 'Roanoke city Council',
      seats: 6,
      placeholder: false,
    });
    const cityRevenue = rowOffice('va-roanoke-commissioner-of-the-revenue', {
      jurisdiction_key: cityUnit,
      office_type_id: 'county-assessor',
      title: 'Roanoke city Commissioner of the Revenue',
      seats: 1,
      placeholder: false,
    });
    const records = new Map(
      [countyBoard, countyRevenue, cityCouncil, cityRevenue].map((o) => [
        o.slug,
        { title: o.title, placeholder: o.placeholder },
      ]),
    );

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Commissioner of the Revenue',
        seat: null,
        unitName: 'Albemarle County',
        unitOffices: [countyBoard, countyRevenue].map(bodyOfficeOf),
        records,
      }),
    ).toEqual({ slug: countyRevenue.slug, seat: null });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Commissioner of the Revenue',
        seat: null,
        unitName: 'Roanoke city',
        unitOffices: [cityCouncil, cityRevenue].map(bodyOfficeOf),
        records,
      }),
    ).toEqual({ slug: cityRevenue.slug, seat: null });
  });

  it('routes New England town offices to their own multi-seat families and keeps non-governing boards off the select board without breaking county or township supervisors', () => {
    const nonGoverningPairs: readonly {
      readonly office_title: string;
      readonly body_name: string | null;
      readonly family: string | null;
    }[] = [
      {
        office_title: 'Supervisor of the Checklist',
        body_name: null,
        family: 'checklist_supervisor',
      },
      {
        office_title: 'Supervisors of the Checklist',
        body_name: 'Supervisors of the Checklist',
        family: 'checklist_supervisor',
      },
      {
        office_title: 'Board of Supervisors of the Checklist',
        body_name: null,
        family: 'checklist_supervisor',
      },
      { office_title: 'Checklist Supervisor', body_name: null, family: 'checklist_supervisor' },
      { office_title: 'Trustee of Trust Funds', body_name: null, family: 'trust_fund_trustee' },
      {
        office_title: 'Trustee of the Trust Funds',
        body_name: 'Trustees of Trust Funds',
        family: 'trust_fund_trustee',
      },
      { office_title: 'Trustees of Trust Funds', body_name: null, family: 'trust_fund_trustee' },
      { office_title: 'Trustee of Public Funds', body_name: null, family: 'trust_fund_trustee' },
      {
        office_title: 'Trustees of Public Funds',
        body_name: 'Trustees of Public Funds',
        family: 'trust_fund_trustee',
      },
      { office_title: 'Trust Fund Trustee', body_name: null, family: 'trust_fund_trustee' },
      {
        office_title: 'Commissioner of Trust Funds',
        body_name: null,
        family: 'trust_fund_trustee',
      },
      { office_title: 'Lister', body_name: null, family: 'lister' },
      { office_title: 'Town Lister', body_name: 'Board of Listers', family: 'lister' },
      { office_title: 'Board of Listers', body_name: null, family: 'lister' },
      { office_title: 'Member', body_name: 'Town Board of Listers', family: null },
      { office_title: 'Auditor', body_name: null, family: 'auditor' },
      { office_title: 'Town Auditor', body_name: 'Board of Auditors', family: 'auditor' },
      { office_title: 'Town Auditors', body_name: null, family: 'auditor' },
      { office_title: 'Member', body_name: 'Town Board of Auditors', family: null },
      { office_title: 'Library Trustee', body_name: 'Library Trustees', family: 'library_board' },
      { office_title: 'Trustee of the Public Library', body_name: null, family: 'library_board' },
      { office_title: 'Town Moderator', body_name: null, family: 'moderator' },
      { office_title: 'Town Meeting Moderator', body_name: null, family: 'moderator' },
      { office_title: 'First Constable', body_name: null, family: 'constable' },
      { office_title: 'Tree Warden', body_name: null, family: 'tree_warden' },
      { office_title: 'Cemetery Trustees', body_name: null, family: 'cemetery_commission' },
      {
        office_title: 'Cemetery Trustee',
        body_name: 'Board of Cemetery Trustees',
        family: 'cemetery_commission',
      },
      {
        office_title: 'Cemetery Commissioner',
        body_name: 'Cemetery Commission',
        family: 'cemetery_commission',
      },
      { office_title: 'Road Commissioner', body_name: null, family: 'highway_superintendent' },
      { office_title: 'Road Commissioners', body_name: null, family: 'highway_superintendent' },
      { office_title: 'Highway Commissioners', body_name: null, family: 'highway_superintendent' },
      {
        office_title: 'Planning Board Member',
        body_name: 'Planning Board',
        family: 'planning_and_zoning',
      },
      { office_title: 'Zoning Board of Adjustment', body_name: 'Zoning Board', family: null },
      {
        office_title: 'Water Commissioner',
        body_name: 'Water Commission',
        family: 'water_commission',
      },
      {
        office_title: 'Sewer Commissioner',
        body_name: 'Sewer Commission',
        family: 'sewer_commission',
      },
      { office_title: 'Budget Committee Member', body_name: 'Budget Committee', family: null },
      { office_title: 'Finance Committee Member', body_name: 'Finance Committee', family: null },
      { office_title: 'School Board Member', body_name: 'School Board', family: null },
      { office_title: 'School Committee Member', body_name: 'School Committee', family: null },
    ];

    for (const pair of nonGoverningPairs) {
      for (const state of ['NH', 'VT', 'ME', 'MA'] as const) {
        expect(
          classifyDirectoryRole(
            { office_title: pair.office_title, body_name: pair.body_name, role: null },
            'township',
            state,
          ),
          `${state} township: ${pair.office_title} / ${pair.body_name ?? ''}`,
        ).toBeNull();
      }
      expect(
        canonicalRowOfficerFamily(pair.office_title),
        `canonical family: ${pair.office_title}`,
      ).toBe(pair.family);
    }

    // Even without unitKind, checklist, trust fund, public fund, cemetery, and road commissioner
    // phrases never classify as a governing-body member.
    for (const title of [
      'Supervisor of the Checklist',
      'Trustee of Trust Funds',
      'Trustee of Public Funds',
      'Cemetery Trustees',
      'Road Commissioner',
      'Road Commissioners',
      'Library Trustee',
      'Lister',
      'Town Auditor',
    ]) {
      expect(
        classifyDirectoryRole({ office_title: title, body_name: null, role: null }),
        title,
      ).toBeNull();
    }

    // Deputies and assistants stay rejected.
    for (const deputy of [
      'Deputy Lister',
      'Assistant Supervisor of the Checklist',
      'Deputy Trustee of Trust Funds',
      'Assistant Town Moderator',
    ]) {
      expect(canonicalRowOfficerFamily(deputy), deputy).toBeNull();
    }

    // Real governing bodies remain intact: Select Boards, county Boards of Supervisors,
    // Michigan/PA/NY township Supervisors, village/township Trustees, and special-district
    // cemetery and library boards.
    for (const state of ['NH', 'VT', 'ME', 'MA'] as const) {
      for (const title of [
        'Selectman',
        'Selectwoman',
        'Selectperson',
        'Select Board Member',
        'Selectboard',
      ]) {
        expect(
          classifyDirectoryRole(
            { office_title: title, body_name: null, role: null },
            'township',
            state,
          ),
          `${state} ${title}`,
        ).toBe('member');
      }
    }
    for (const state of ['CA', 'IA', 'MS', 'VA', 'WI', 'NY', 'AZ'] as const) {
      expect(
        classifyDirectoryRole(
          { office_title: 'Supervisor', body_name: 'Board of Supervisors', role: null },
          'county',
          state,
        ),
        `${state} county supervisor`,
      ).toBe('member');
      expect(
        classifyDirectoryRole(
          { office_title: 'County Supervisor', body_name: null, role: null },
          'county',
          state,
        ),
        `${state} county supervisor bare`,
      ).toBe('member');
    }
    for (const state of ['MI', 'PA', 'NY', 'WI', 'IL'] as const) {
      expect(
        classifyDirectoryRole(
          { office_title: 'Supervisor', body_name: null, role: null },
          'township',
          state,
        ),
        `${state} township supervisor`,
      ).toBe('member');
      expect(
        classifyDirectoryRole(
          { office_title: 'Township Supervisor', body_name: 'Township Board', role: null },
          'township',
          state,
        ),
        `${state} township supervisor full`,
      ).toBe('member');
    }
    expect(
      classifyDirectoryRole(
        { office_title: 'Village Trustee', body_name: 'Village Board', role: null },
        'city',
        'IL',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'Township Trustee', body_name: null, role: null },
        'township',
        'OH',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'Trustee', body_name: 'Oak Grove Cemetery District', role: null },
        'special_district',
        'CA',
      ),
    ).toBe('member');

    // End-to-end New Hampshire town placement: mixed select board, supervisors of the checklist,
    // trustees of trust funds, partial library trustees (2 of 3), moderator, clerk, treasurer,
    // and unmodeled side boards (cemetery, road commissioner, planning, water, school).
    const amherst = rowJurisdiction('census:330001', {
      name: 'Amherst town',
      kind: 'township',
      state: 'NH',
    });
    const nhSelectman = rowOffice('nh-amherst-town-selectman', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-board',
      title: 'Selectman, Amherst town',
      seats: 3,
      body_size: 3,
    });
    const nhChecklist = rowOffice('nh-amherst-town-supervisor-of-the-checklist', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-officer',
      title: 'Supervisor of the checklist, Amherst town',
      seats: 3,
      body_size: 3,
    });
    const nhTrustFunds = rowOffice('nh-amherst-town-trustee-of-trust-funds', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-officer',
      title: 'Trustee of trust funds, Amherst town',
      seats: 3,
      body_size: 3,
    });
    const nhLibrary = rowOffice('nh-amherst-town-library-trustee', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-officer',
      title: 'Library trustee, Amherst town',
      seats: 3,
      body_size: 3,
    });
    const nhModerator = rowOffice('nh-amherst-town-town-moderator', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-officer',
      title: 'Town moderator, Amherst town',
      seats: 1,
    });
    const nhClerk = rowOffice('nh-amherst-town-town-clerk', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-officer',
      title: 'Town clerk, Amherst town',
      seats: 1,
    });
    const nhTreasurer = rowOffice('nh-amherst-town-town-treasurer', {
      jurisdiction_key: amherst.source_key,
      office_type_id: 'township-officer',
      title: 'Town treasurer, Amherst town',
      seats: 1,
    });
    const nhOffices = [
      nhSelectman,
      nhChecklist,
      nhTrustFunds,
      nhLibrary,
      nhModerator,
      nhClerk,
      nhTreasurer,
    ];
    const nhBodyOffices = nhOffices.map(bodyOfficeOf);
    const nhRefs = nhOffices.map((o) =>
      officeRef(o.slug, {
        jurisdiction_key: amherst.source_key,
        office_type_id: o.office_type_id,
        seats: o.seats,
        body_size: o.body_size,
      }),
    );
    const nhRecords = new Map(nhOffices.map((o) => [o.slug, o]));

    const mkNhRow = (
      officeTitle: string,
      bodyName: string | null,
      full: string,
      first: string,
      last: string,
      termEnd: string | null = '2028-03-14',
    ) =>
      holderFrom({
        directory: 'nh-town-directory',
        unit: { state: 'NH', name: 'Amherst', kind: 'town', county: null },
        officeTitle,
        bodyName,
        holder: syntheticHolder(full, first, last),
        termEnd,
        selection: 'elected',
        sourceUrl: 'https://www.amherstnh.gov/town-officers',
        quote: `Amherst | ${officeTitle} | ${full}`,
        readOn: TODAY,
      });

    const nhRows = [
      mkNhRow('Selectman', 'Select Board', 'Alice Select', 'Alice', 'Select', '2027-03-09'),
      mkNhRow('Selectman', 'Select Board', 'Bob Select', 'Bob', 'Select', '2028-03-14'),
      mkNhRow('Select Board Member', 'Select Board', 'Cara Select', 'Cara', 'Select', '2029-03-13'),
      mkNhRow(
        'Supervisor of the Checklist',
        'Supervisors of the Checklist',
        'Dan Check',
        'Dan',
        'Check',
        '2028-03-14',
      ),
      mkNhRow(
        'Supervisor of the Checklist',
        'Supervisors of the Checklist',
        'Eve Check',
        'Eve',
        'Check',
        '2030-03-12',
      ),
      mkNhRow('Supervisors of the Checklist', null, 'Fay Check', 'Fay', 'Check', '2032-03-09'),
      mkNhRow(
        'Trustee of the Trust Funds',
        'Trustees of Trust Funds',
        'Gus Fund',
        'Gus',
        'Fund',
        '2027-03-09',
      ),
      mkNhRow('Trustee of Trust Funds', null, 'Hana Fund', 'Hana', 'Fund', '2028-03-14'),
      mkNhRow('Trust Fund Trustee', null, 'Ian Fund', 'Ian', 'Fund', '2029-03-13'),
      mkNhRow('Library Trustee', 'Library Trustees', 'Joy Book', 'Joy', 'Book', '2028-03-14'),
      mkNhRow('Library Trustee', 'Library Trustees', 'Ken Book', 'Ken', 'Book', '2029-03-13'),
      mkNhRow('Town Moderator', null, 'Leo Mod', 'Leo', 'Mod', '2028-03-14'),
      mkNhRow('Town Clerk', null, 'Mia Clerk', 'Mia', 'Clerk', '2028-03-14'),
      mkNhRow('Town Treasurer', null, 'Ned Treas', 'Ned', 'Treas', '2028-03-14'),
      mkNhRow('Cemetery Trustees', 'Cemetery Trustees', 'Ora Cem', 'Ora', 'Cem', '2028-03-14'),
      mkNhRow('Road Commissioner', null, 'Pat Road', 'Pat', 'Road', '2028-03-14'),
      mkNhRow('Planning Board Member', 'Planning Board', 'Quin Plan', 'Quin', 'Plan', '2028-03-14'),
      mkNhRow(
        'Zoning Board of Adjustment',
        'Zoning Board',
        'Ray Zone',
        'Ray',
        'Zone',
        '2028-03-14',
      ),
      mkNhRow('Water Commissioner', 'Water Commission', 'Sue Water', 'Sue', 'Water', '2028-03-14'),
      mkNhRow(
        'Budget Committee Member',
        'Budget Committee',
        'Tom Budget',
        'Tom',
        'Budget',
        '2028-03-14',
      ),
      mkNhRow('School Board Member', 'School Board', 'Una School', 'Una', 'School', '2028-03-14'),
    ];

    const nhPlaced = placeDirectoryRows({
      rows: nhRows,
      units: [amherst],
      offices: nhBodyOffices,
      refs: nhRefs,
      records: nhRecords,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });
    const nhMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: nhPlaced.holdings,
      seats: new Map(nhOffices.map((o) => [o.slug, o.seats])),
      derived: [],
    });
    const nhByOffice = new Map<string, string[]>();
    const nhPersonByKey = new Map(nhMerged.people.map((p) => [p.source_key, p.name]));
    for (const h of nhMerged.officeholders) {
      const list = nhByOffice.get(h.office_key) ?? [];
      list.push(nhPersonByKey.get(h.person_key) ?? '');
      nhByOffice.set(h.office_key, list);
    }
    expect(nhMerged.counts['roster_over_seats']).toBe(0);
    expect(nhByOffice.get(nhSelectman.slug)?.sort()).toEqual([
      'Alice Select',
      'Bob Select',
      'Cara Select',
    ]);
    expect(nhByOffice.get(nhChecklist.slug)?.sort()).toEqual([
      'Dan Check',
      'Eve Check',
      'Fay Check',
    ]);
    expect(nhByOffice.get(nhTrustFunds.slug)?.sort()).toEqual([
      'Gus Fund',
      'Hana Fund',
      'Ian Fund',
    ]);
    expect(nhByOffice.get(nhLibrary.slug)?.sort()).toEqual(['Joy Book', 'Ken Book']);
    expect(nhByOffice.get(nhModerator.slug)).toEqual(['Leo Mod']);
    expect(nhByOffice.get(nhClerk.slug)).toEqual(['Mia Clerk']);
    expect(nhByOffice.get(nhTreasurer.slug)).toEqual(['Ned Treas']);

    // Three Supervisors of the Checklist alone (without Selectmen) must NEVER land on Select Board.
    const checklistOnly = placeDirectoryRows({
      rows: nhRows.slice(3, 6),
      units: [amherst],
      offices: nhBodyOffices,
      refs: nhRefs,
      records: nhRecords,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });
    expect(checklistOnly.holdings.every((h) => h.officeKey === nhChecklist.slug)).toBe(true);
    expect(checklistOnly.holdings).toHaveLength(3);

    // End-to-end Vermont town placement (Peru town, census:114408): partial multi-seat lists
    // (1 of 3 listers and 2 of 3 auditors) place with their term_end dates, while Trustee of
    // Public Funds, Cemetery Trustees, and Road Commissioner stay off the Selectboard.
    const peru = rowJurisdiction('census:114408', {
      name: 'Peru town',
      kind: 'township',
      state: 'VT',
    });
    const vtSelectboard = rowOffice('vt-peru-town-selectboard-member', {
      jurisdiction_key: peru.source_key,
      office_type_id: 'township-board',
      title: 'Selectboard member, Peru town',
      seats: 3,
      body_size: 3,
    });
    const vtLister = rowOffice('vt-peru-town-lister', {
      jurisdiction_key: peru.source_key,
      office_type_id: 'township-officer',
      title: 'Lister, Peru town',
      seats: 3,
      body_size: 3,
    });
    const vtAuditor = rowOffice('vt-peru-town-auditor', {
      jurisdiction_key: peru.source_key,
      office_type_id: 'township-officer',
      title: 'Auditor, Peru town',
      seats: 3,
      body_size: 3,
    });
    const vtOffices = [vtSelectboard, vtLister, vtAuditor];
    const vtPlaced = placeDirectoryRows({
      rows: [
        holderFrom({
          directory: 'vt-town-results',
          unit: { state: 'VT', name: 'Peru', kind: 'town', county: null },
          officeTitle: 'Lister',
          bodyName: null,
          holder: syntheticHolder('Val Lister', 'Val', 'Lister'),
          termEnd: '2029-03-06',
          selection: 'elected',
          sourceUrl: 'https://www.peruvt.org/town-officers',
          quote: 'Peru | Lister | Val Lister | 2029-03-06',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'vt-town-results',
          unit: { state: 'VT', name: 'Peru', kind: 'town', county: null },
          officeTitle: 'Town Auditor',
          bodyName: null,
          holder: syntheticHolder('Walt Audit', 'Walt', 'Audit'),
          termEnd: '2028-03-07',
          selection: 'elected',
          sourceUrl: 'https://www.peruvt.org/town-officers',
          quote: 'Peru | Town Auditor | Walt Audit | 2028-03-07',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'vt-town-results',
          unit: { state: 'VT', name: 'Peru', kind: 'town', county: null },
          officeTitle: 'Auditors',
          bodyName: 'Board of Auditors',
          holder: syntheticHolder('Xena Audit', 'Xena', 'Audit'),
          termEnd: '2029-03-06',
          selection: 'elected',
          sourceUrl: 'https://www.peruvt.org/town-officers',
          quote: 'Peru | Auditors | Xena Audit | 2029-03-06',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'vt-town-results',
          unit: { state: 'VT', name: 'Peru', kind: 'town', county: null },
          officeTitle: 'Trustee of Public Funds',
          bodyName: 'Trustees of Public Funds',
          holder: syntheticHolder('Yuri Fund', 'Yuri', 'Fund'),
          termEnd: '2028-03-07',
          selection: 'elected',
          sourceUrl: 'https://www.peruvt.org/town-officers',
          quote: 'Peru | Trustee of Public Funds | Yuri Fund',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'vt-town-results',
          unit: { state: 'VT', name: 'Peru', kind: 'town', county: null },
          officeTitle: 'Cemetery Trustees',
          bodyName: null,
          holder: syntheticHolder('Zoe Cem', 'Zoe', 'Cem'),
          termEnd: '2028-03-07',
          selection: 'elected',
          sourceUrl: 'https://www.peruvt.org/town-officers',
          quote: 'Peru | Cemetery Trustees | Zoe Cem',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'vt-town-results',
          unit: { state: 'VT', name: 'Peru', kind: 'town', county: null },
          officeTitle: 'Road Commissioner',
          bodyName: null,
          holder: syntheticHolder('Art Road', 'Art', 'Road'),
          termEnd: '2028-03-07',
          selection: 'elected',
          sourceUrl: 'https://www.peruvt.org/town-officers',
          quote: 'Peru | Road Commissioner | Art Road',
          readOn: TODAY,
        }),
      ],
      units: [peru],
      offices: vtOffices.map(bodyOfficeOf),
      refs: vtOffices.map((o) =>
        officeRef(o.slug, {
          jurisdiction_key: peru.source_key,
          office_type_id: o.office_type_id,
          seats: o.seats,
          body_size: o.body_size,
        }),
      ),
      records: new Map(vtOffices.map((o) => [o.slug, o])),
      checkedAt: CHECKED_AT,
      today: TODAY,
    });
    const vtMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: vtPlaced.holdings,
      seats: new Map(vtOffices.map((o) => [o.slug, o.seats])),
      derived: [],
    });
    const vtPersonByKey = new Map(vtMerged.people.map((p) => [p.source_key, p.name]));
    expect(vtMerged.counts['roster_over_seats']).toBe(0);
    expect(
      vtMerged.officeholders
        .map((h) => [h.office_key, vtPersonByKey.get(h.person_key), h.term_end])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    ).toEqual([
      [vtLister.slug, 'Val Lister', '2029-03-06'],
      [vtAuditor.slug, 'Walt Audit', '2028-03-07'],
      [vtAuditor.slug, 'Xena Audit', '2029-03-06'],
    ]);

    // End-to-end regression guard: county Boards of Supervisors and Michigan township Supervisors
    // still land on their governing boards cleanly.
    const iaCounty = rowJurisdiction('census:190001', {
      name: 'Story County',
      kind: 'county',
      state: 'IA',
    });
    const iaSupervisors = rowOffice('ia-story-county-board-of-supervisors', {
      jurisdiction_key: iaCounty.source_key,
      office_type_id: 'county-commission',
      title: 'Story County Board of Supervisors',
      seats: 3,
      body_size: 3,
    });
    const miTownship = rowJurisdiction('census:260001', {
      name: 'Canton charter township',
      kind: 'township',
      state: 'MI',
    });
    const miBoard = rowOffice('mi-canton-charter-township-board', {
      jurisdiction_key: miTownship.source_key,
      office_type_id: 'township-board',
      title: 'Canton charter township Board',
      seats: 7,
      body_size: 7,
    });
    const supervisorPlaced = placeDirectoryRows({
      rows: [
        holderFrom({
          directory: 'ia-county-supervisors',
          unit: { state: 'IA', name: 'Story County', kind: 'county', county: null },
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          holder: syntheticHolder('Beth CountySup', 'Beth', 'CountySup'),
          selection: 'elected',
          sourceUrl: 'https://www.storycountyiowa.gov/supervisors',
          quote: 'Story County | Board of Supervisors | Beth CountySup',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'mi-sample-township-directory',
          unit: { state: 'MI', name: 'Canton Township', kind: 'township', county: null },
          officeTitle: 'Township Supervisor',
          bodyName: 'Township Board',
          holder: syntheticHolder('Carl TwpSup', 'Carl', 'TwpSup'),
          selection: 'elected',
          sourceUrl: 'https://www.cantonmi.gov/board',
          quote: 'Canton Township | Township Supervisor | Carl TwpSup',
          readOn: TODAY,
        }),
      ],
      units: [iaCounty, miTownship],
      offices: [iaSupervisors, miBoard].map(bodyOfficeOf),
      refs: [iaSupervisors, miBoard].map((o) =>
        officeRef(o.slug, {
          jurisdiction_key: o.jurisdiction_key,
          office_type_id: o.office_type_id,
          seats: o.seats,
          body_size: o.body_size,
        }),
      ),
      records: new Map([
        [iaSupervisors.slug, iaSupervisors],
        [miBoard.slug, miBoard],
      ]),
      checkedAt: CHECKED_AT,
      today: TODAY,
    });
    expect(supervisorPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [iaSupervisors.slug, 'Beth CountySup'],
      [miBoard.slug, 'Carl TwpSup'],
    ]);
  });

  it('keeps governing-body seats when a town name contains park, water, light, or harbor while still rejecting real side boards', () => {
    // Winter Park, Oak Park, Menlo Park, and Watertown city councils keep their seats.
    expect(
      classifyDirectoryRole(
        {
          office_title: 'City Commissioner',
          body_name: 'Winter Park City Commission',
          role: null,
          unit_name: 'Winter Park',
        },
        'city',
        'FL',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Village Trustee',
          body_name: 'Oak Park Village Board',
          role: null,
          unit_name: 'Oak Park village',
        },
        'city',
        'IL',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Menlo Park City Council Member',
          body_name: 'Menlo Park City Council',
          role: null,
          unit_name: 'Menlo Park city',
        },
        'city',
        'CA',
      ),
    ).toBe('member');

    // Real park/water/harbor side boards in Winter Park still get no council seat.
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Commissioner',
          body_name: 'Winter Park Parks and Recreation Board',
          role: null,
          unit_name: 'Winter Park',
        },
        'city',
        'FL',
      ),
    ).toBeNull();
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Commissioner',
          body_name: 'Park Board',
          role: null,
          unit_name: 'Winter Park',
        },
        'city',
        'FL',
      ),
    ).toBeNull();
  });

  it('matches Township/Town/Plantation row-officer titles, Illinois Super./Treas., and NH village/fire/water district clerks without touching NJ Township Committee', () => {
    // Township Treasurer, Township Fiscal Officer, Township Assessor across KS/MI/MN/ND/SD/OH/IL.
    expect(canonicalRowOfficerFamily('Township Treasurer')).toBe('treasurer');
    expect(canonicalRowOfficerFamily('Township Fiscal Officer')).toBe('treasurer');
    expect(canonicalRowOfficerFamily('Township Assessor')).toBe('assessor');
    expect(canonicalRowOfficerFamily('Township Tax Collector')).toBe('tax_collector');
    expect(canonicalRowOfficerFamily('Township Constable')).toBe('constable');
    expect(canonicalRowOfficerFamily('Town First Constable')).toBe('constable');
    expect(canonicalRowOfficerFamily('Town Justice of the Peace')).toBe('justice_of_the_peace');
    expect(canonicalRowOfficerFamily('Plantation Clerk')).toBe('county_clerk');
    expect(canonicalRowOfficerFamily('Plantation Treasurer')).toBe('treasurer');
    expect(canonicalRowOfficerFamily('Plantation Collector')).toBe('tax_collector');
    expect(canonicalRowOfficerFamily('Village District Clerk')).toBe('county_clerk');
    expect(canonicalRowOfficerFamily('Precinct Clerk')).toBe('county_clerk');
    expect(canonicalRowOfficerFamily('District Clerk')).toBe('district_court_clerk');

    // End-to-end township treasurer placement across KS, MI, MN, ND, SD, OH, IL.
    for (const [state, officeTitle, printedTitle] of [
      ['KS', 'Fixture Township Treasurer', 'Township Treasurer'],
      ['MI', 'Fixture Township Treasurer', 'Township Treasurer'],
      ['MN', 'Fixture Township Treasurer', 'Township Treasurer'],
      ['ND', 'Fixture Township Treasurer', 'Township Treasurer'],
      ['SD', 'Fixture Township Treasurer', 'Township Treasurer'],
      ['OH', 'Fixture Township Fiscal Officer', 'Township Fiscal Officer'],
      ['IL', 'Fixture Township Assessor', 'Township Assessor'],
      ['ND', 'Fixture Township Assessor', 'Township Assessor'],
      ['PA', 'Fixture Township Tax Collector', 'Township Tax Collector'],
      ['PA', 'Fixture Township Constable', 'Township Constable'],
      ['VT', 'First constable, Fixture town', 'Town First Constable'],
      ['ME', 'Fixture Plantation Clerk', 'Plantation Clerk'],
      ['ME', 'Fixture Plantation Treasurer', 'Plantation Treasurer'],
      ['ME', 'Fixture Plantation Collector of Taxes', 'Plantation Collector'],
    ] as const) {
      const unitKey = `census:99${String(state.charCodeAt(0))}${String(state.charCodeAt(1))}`;
      const unitName = state === 'ME' ? 'Fixture Plantation' : 'Fixture Township';
      const unit = rowJurisdiction(unitKey, { name: unitName, state, kind: 'township' });
      const slug = `${state.toLowerCase()}-fixture-${printedTitle.toLowerCase().replace(/[^a-z]+/gu, '-')}`;
      const rawOffice = rowOffice(slug, {
        jurisdiction_key: unitKey,
        title: officeTitle,
        office_type_id: 'township-officer',
        seats: 1,
        body_size: 1,
        placeholder: false,
      });
      const rec: DirectoryOfficeRecord = {
        title: officeTitle,
        district_key: rawOffice.district_key,
        placeholder: false,
        partisan: false,
      };
      const row = directoryHolderOf(
        makeDirectoryRow({
          directory: `${state.toLowerCase()}-townships`,
          unit: { state, name: unitName, kind: 'township', county: null },
          officeTitle: printedTitle,
          holder: {
            full: 'Elena Morales',
            first: 'Elena',
            middle: null,
            last: 'Morales',
            suffix: null,
            nickname: null,
          },
          selection: 'elected',
          sourceUrl: 'https://fixture.example.gov/townships',
          quote: `${unitName} | ${printedTitle} | Elena Morales`,
          readOn: '2026-12-26',
        }),
      );
      if (row === null) throw new Error(`expected holder for ${state} ${printedTitle}`);
      const placed = placeDirectoryRows({
        rows: [row],
        units: [unit],
        offices: [bodyOfficeOf({ ...rawOffice, unit_name: unitName })],
        records: new Map([[slug, rec]]),
        checkedAt: '2026-12-26T12:00:00.000Z',
        today: '2026-12-26',
      });
      expect(
        placed.holdings.map((h) => h.officeKey),
        `${state} ${printedTitle}`,
      ).toEqual([slug]);
    }

    // Vermont Town Justice of the Peace (`trial-judge` office type).
    const vtUnit = rowJurisdiction('census:509901', {
      name: 'Fixture town',
      state: 'VT',
      kind: 'township',
    });
    const vtJpSlug = 'vt-fixture-town-justice-of-the-peace';
    const vtJpRaw = rowOffice(vtJpSlug, {
      jurisdiction_key: vtUnit.source_key,
      title: 'Justice of the peace, Fixture town',
      office_type_id: 'trial-judge',
      seats: 5,
      body_size: 5,
      placeholder: false,
    });
    const vtJpRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'vt-towns',
        unit: { state: 'VT', name: 'Fixture town', kind: 'township', county: null },
        officeTitle: 'Town Justice of the Peace',
        holder: {
          full: 'Caleb Foster',
          first: 'Caleb',
          middle: null,
          last: 'Foster',
          suffix: null,
          nickname: null,
        },
        selection: 'elected',
        sourceUrl: 'https://fixture.vt.gov/town',
        quote: 'Fixture town | Town Justice of the Peace | Caleb Foster',
        readOn: '2026-12-26',
      }),
    );
    if (vtJpRow === null) throw new Error('expected VT JP holder');
    const vtPlaced = placeDirectoryRows({
      rows: [vtJpRow],
      units: [vtUnit],
      offices: [bodyOfficeOf({ ...vtJpRaw, unit_name: vtUnit.name })],
      records: new Map([
        [
          vtJpSlug,
          {
            slug: vtJpSlug,
            title: vtJpRaw.title,
            office_type_id: 'trial-judge',
            district_key: vtJpRaw.district_key,
            seats: 5,
            body_size: 5,
            placeholder: false,
            partisan: false,
          },
        ],
      ]),
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
    });
    expect(vtPlaced.holdings.map((h) => h.officeKey)).toEqual([vtJpSlug]);

    // Illinois township head `Super./Treas.` places onto Supervisor and is accepted by il-comptroller.
    expect(isTownSupervisorTitle('Super./Treas.')).toBe(true);
    expect(
      classifyDirectoryRole(
        { office_title: 'Super./Treas.', body_name: null, role: null, unit_name: 'Oak Township' },
        'township',
        'IL',
      ),
    ).toBe('member');
    const headers = [
      'County',
      'UnitName',
      'Description',
      'Code',
      'FirstName',
      'LastName',
      'Title',
      'CEOFName',
      'CEOLName',
      'CEOTitle',
      'CFOFName',
      'CFOLName',
      'CFOTitle',
      'PAFName',
      'PALName',
      'PATitle',
      'TIFFName',
      'TIFLName',
      'TIFTitle',
      'FOIAFName',
      'FOIALName',
      'FOIATitle',
      ...Array.from({ length: 48 }, (_, i) => `Extra${String(i + 1)}`),
    ];
    const rowCells = new Array<string>(70).fill('');
    rowCells[0] = 'Adams';
    rowCells[1] = 'Oak';
    rowCells[2] = 'Township';
    rowCells[3] = '001/002/01';
    rowCells[7] = 'Jordan';
    rowCells[8] = 'Vance';
    rowCells[9] = 'Super./Treas.';
    const ilParsed = illinoisOfficials(`${headers.join(',')}\n${rowCells.join(',')}`);
    expect(ilParsed).toEqual([
      expect.objectContaining({
        unit: 'Oak',
        kind: 'Township',
        title: 'Super./Treas.',
        first: 'Jordan',
        last: 'Vance',
      }),
    ]);

    // Critical guard: New Jersey Township Committee keeps "Township" intact and places as member.
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Township Committee',
          body_name: 'Township Committee',
          role: null,
          unit_name: 'Cedar Township',
        },
        'township',
        'NJ',
      ),
    ).toBe('member');

    // New Hampshire 64 village/water/fire districts: Clerk never lands on Commissioners board.
    const nhUnit = rowJurisdiction('census:330901', {
      name: 'New Hampton Village Precinct',
      state: 'NH',
      kind: 'special_district',
    });
    const nhCommRaw = rowOffice('nh-new-hampton-commissioner', {
      jurisdiction_key: nhUnit.source_key,
      title: 'Commissioner, New Hampton Village Precinct',
      office_type_id: 'water-district-board',
      seats: 3,
      body_size: 3,
      placeholder: false,
    });
    const nhClerkRaw = rowOffice('nh-new-hampton-clerk', {
      jurisdiction_key: nhUnit.source_key,
      title: 'Clerk, New Hampton Village Precinct',
      office_type_id: 'special-district-other',
      seats: 1,
      body_size: 1,
      placeholder: false,
    });
    const nhTreasRaw = rowOffice('nh-new-hampton-treasurer', {
      jurisdiction_key: nhUnit.source_key,
      title: 'Treasurer, New Hampton Village Precinct',
      office_type_id: 'special-district-other',
      seats: 1,
      body_size: 1,
      placeholder: false,
    });
    const nhModRaw = rowOffice('nh-new-hampton-moderator', {
      jurisdiction_key: nhUnit.source_key,
      title: 'Moderator, New Hampton Village Precinct',
      office_type_id: 'special-district-other',
      seats: 1,
      body_size: 1,
      placeholder: false,
    });
    const nhOffices = [nhCommRaw, nhClerkRaw, nhTreasRaw, nhModRaw].map((o) =>
      bodyOfficeOf({ ...o, unit_name: nhUnit.name }),
    );
    expect(nhOffices.every((o) => o.label === null)).toBe(true);
    const nhRecords = new Map<string, DirectoryOfficeRecord>(
      [nhCommRaw, nhClerkRaw, nhTreasRaw, nhModRaw].map((o) => [
        o.slug,
        {
          slug: o.slug,
          title: o.title,
          office_type_id: o.office_type_id,
          district_key: o.district_key,
          seats: o.seats,
          body_size: o.body_size ?? o.seats,
          placeholder: false,
          partisan: false,
        },
      ]),
    );
    const nhRow = (officeTitle: string, full: string) => {
      const [first = full, last = 'Fixture'] = full.split(' ');
      const holder = directoryHolderOf(
        makeDirectoryRow({
          directory: 'nh-village-districts',
          unit: {
            state: 'NH',
            name: 'New Hampton Village Precinct',
            kind: 'special_district',
            county: null,
          },
          officeTitle,
          holder: { full, first, middle: null, last, suffix: null, nickname: null },
          selection: 'elected',
          sourceUrl: 'https://fixture.nh.gov/precinct',
          quote: `New Hampton Village Precinct | ${officeTitle} | ${full}`,
          readOn: '2026-12-26',
        }),
      );
      if (holder === null) throw new Error(`expected NH holder for ${officeTitle}`);
      return holder;
    };
    const nhPlaced = placeDirectoryRows({
      rows: [
        nhRow('Clerk, New Hampton Village Precinct', 'Hannah Patel'),
        nhRow('Treasurer, New Hampton Village Precinct', 'Devon Brooks'),
        nhRow('Moderator, New Hampton Village Precinct', 'Priya Nair'),
        nhRow('Commissioner, New Hampton Village Precinct', 'Caleb Foster'),
      ],
      units: [nhUnit],
      offices: nhOffices,
      records: nhRecords,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
    });
    expect(
      nhPlaced.holdings
        .map((h) => [h.name, h.officeKey] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      ['Caleb Foster', 'nh-new-hampton-commissioner'],
      ['Devon Brooks', 'nh-new-hampton-treasurer'],
      ['Hannah Patel', 'nh-new-hampton-clerk'],
      ['Priya Nair', 'nh-new-hampton-moderator'],
    ]);
  });

  it('places Massachusetts elected town boards onto their dedicated offices across towns without leaking onto Select Board', () => {
    const unitKey = 'census:166479';
    const unitName = 'Freetown town';
    const unit = rowJurisdiction(unitKey, {
      state: 'MA',
      kind: 'township',
      name: unitName,
    });

    const selectBoard = rowOffice('ma-freetown-select-board', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-board',
      title: 'Freetown town Select Board',
      seats: 3,
      placeholder: false,
    });
    const planning = rowOffice('ma-freetown-planning-board', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Planning Board',
      seats: 5,
      placeholder: false,
    });
    const planningAssoc = rowOffice('ma-freetown-planning-board-associate', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Planning Board Associate Member',
      seats: 1,
      placeholder: false,
    });
    const assessors = rowOffice('ma-freetown-board-of-assessors', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Board of Assessors',
      seats: 3,
      placeholder: false,
    });
    const health = rowOffice('ma-freetown-board-of-health', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Board of Health',
      seats: 3,
      placeholder: false,
    });
    const library = rowOffice('ma-freetown-library-trustees', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Library Trustees',
      seats: 6,
      placeholder: false,
    });
    const constables = rowOffice('ma-freetown-constables', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Constables',
      seats: 4,
      placeholder: false,
    });
    const parks = rowOffice('ma-freetown-parks-recreation', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Parks and Recreation Commission',
      seats: 3,
      placeholder: false,
    });
    const cemetery = rowOffice('ma-freetown-cemetery-commission', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Cemetery Commission',
      seats: 3,
      placeholder: false,
    });
    const waterSewer = rowOffice('ma-freetown-water-sewer', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Water and Sewer Commission',
      seats: 3,
      placeholder: false,
    });
    const lightBoard = rowOffice('ma-freetown-light-board', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Municipal Light Board',
      seats: 3,
      placeholder: false,
    });
    const trustFunds = rowOffice('ma-freetown-trust-funds', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Commissioners of Trust Funds',
      seats: 3,
      placeholder: false,
    });
    const highway = rowOffice('ma-freetown-highway-surveyor', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Highway Surveyor',
      seats: 1,
      placeholder: false,
    });
    const collector = rowOffice('ma-freetown-tax-collector', {
      jurisdiction_key: unitKey,
      office_type_id: 'township-officer',
      title: 'Freetown town Tax Collector',
      seats: 1,
      placeholder: false,
    });

    const allOffices = [
      selectBoard,
      planning,
      planningAssoc,
      assessors,
      health,
      library,
      constables,
      parks,
      cemetery,
      waterSewer,
      lightBoard,
      trustFunds,
      highway,
      collector,
    ];
    const records = new Map(
      allOffices.map((o) => [o.slug, { title: o.title, placeholder: o.placeholder }]),
    );
    const bodyOffices = allOffices.map(bodyOfficeOf);

    const cases: readonly (readonly [string, string, string])[] = [
      ['Planning Board Member', 'Jordan Maple', planning.slug],
      ['Planning Board Associate Member', 'Avery Pine', planningAssoc.slug],
      ['Board of Assessors Member', 'Morgan Birch', assessors.slug],
      ['Assessor', 'Casey Cedar', assessors.slug],
      ['Board of Health Member', 'Taylor Elm', health.slug],
      ['Morse Institute Library Trustee', 'Riley Oak', library.slug],
      ['Public Library Trustee', 'Quinn Ash', library.slug],
      ['Constable', 'Drew Beech', constables.slug],
      ['Recreation and Parks Commissioner', 'Jamie Alder', parks.slug],
      ['Cemetery Commissioner', 'Skyler Spruce', cemetery.slug],
      ['Water & Sewer Commissioner', 'Robin Larch', waterSewer.slug],
      ['Municipal Light Board Member', 'Rowan Fir', lightBoard.slug],
      ['Commissioner of Trust Funds', 'Sage Aspen', trustFunds.slug],
      ['Highway Surveyor', 'Devon Willow', highway.slug],
      ['Tax Collector', 'Kendall Cypress', collector.slug],
    ];

    for (const [officeTitle, , expectedSlug] of cases) {
      expect(
        classifyDirectoryRole(
          { office_title: officeTitle, body_name: null, role: null },
          'township',
          'MA',
        ),
        officeTitle,
      ).toBeNull();
      expect(
        matchCanonicalRowOfficer({
          officeTitle,
          seat: null,
          unitName,
          unitOffices: bodyOffices,
          records,
        }),
        officeTitle,
      ).toEqual({ slug: expectedSlug, seat: null });
    }

    // Associate judges / deputy clerks remain blocked by NON_PRINCIPAL_OFFICER.
    expect(canonicalRowOfficerFamily('Associate Judge')).toBeNull();
    expect(canonicalRowOfficerFamily('Assistant Assessor')).toBeNull();
    expect(canonicalRowOfficerFamily('Deputy Town Clerk')).toBeNull();

    // End-to-end directory placement places all synthetic board holders onto their exact offices
    // and zero onto the Select Board.
    const rows = cases.map(([officeTitle, fullName]) => {
      const [first = '', last = ''] = fullName.split(' ');
      return holderFrom({
        directory: 'ma-town-boards',
        unit: { state: 'MA', name: 'Freetown', kind: 'town', county: null },
        officeTitle,
        bodyName: null,
        seat: null,
        holder: syntheticHolder(fullName, first, last),
        role: null,
        termStart: null,
        termEnd: '2028',
        bodySize: null,
        selection: 'elected',
        unitSite: 'https://www.freetownma.gov/',
        bodyPage: 'https://www.freetownma.gov/1296/Elected-Officials-Federal-State-Local',
        sourceUrl: 'https://www.freetownma.gov/1296/Elected-Officials-Federal-State-Local',
        quote: `Freetown | ${officeTitle} | ${fullName}`,
        readOn: TODAY,
      });
    });

    const placed = placeDirectoryRows({
      rows,
      units: [unit],
      offices: bodyOffices,
      refs: allOffices.map((o) =>
        officeRef(o.slug, {
          jurisdiction_key: unitKey,
          office_type_id: o.office_type_id,
          seats: o.seats,
          district_key: o.district_key,
        }),
      ),
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.filter((h) => h.officeKey === selectBoard.slug)).toEqual([]);
    expect(placed.holdings).toHaveLength(cases.length);
    for (const [, fullName, expectedSlug] of cases) {
      expect(
        placed.holdings.some((h) => h.name === fullName && h.officeKey === expectedSlug),
        `${fullName} -> ${expectedSlug}`,
      ).toBe(true);
    }

    // Towns with separate Water Commission and Sewer Commission never collide.
    const sepUnitKey = 'census:106154';
    const waterOnly = rowOffice('ma-abington-water', {
      jurisdiction_key: sepUnitKey,
      office_type_id: 'township-officer',
      title: 'Abington town Water Commission',
      seats: 3,
      placeholder: false,
    });
    const sewerOnly = rowOffice('ma-abington-sewer', {
      jurisdiction_key: sepUnitKey,
      office_type_id: 'township-officer',
      title: 'Abington town Sewer Commission',
      seats: 5,
      placeholder: false,
    });
    const sepRecords = new Map(
      [waterOnly, sewerOnly].map((o) => [o.slug, { title: o.title, placeholder: o.placeholder }]),
    );
    const sepOffices = [waterOnly, sewerOnly].map(bodyOfficeOf);
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Water Commissioner',
        seat: null,
        unitName: 'Abington town',
        unitOffices: sepOffices,
        records: sepRecords,
      }),
    ).toEqual({ slug: waterOnly.slug, seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Sewer Commissioner',
        seat: null,
        unitName: 'Abington town',
        unitOffices: sepOffices,
        records: sepRecords,
      }),
    ).toEqual({ slug: sewerOnly.slug, seat: null });
  });

  it('seats Broward County Florida precinct committee members on precinct:FL:12011 keys while holding unverified 2020 Florida VTDs', () => {
    const browardDem = rowJurisdiction('party:FL:12011:democratic', {
      state: 'FL',
      kind: 'party',
      name: 'Broward County Democratic Party',
    });
    const browardRep = rowJurisdiction('party:FL:12011:republican', {
      state: 'FL',
      kind: 'party',
      name: 'Broward County Republican Party',
    });
    const sarasotaRep = rowJurisdiction('party:FL:12115:republican', {
      state: 'FL',
      kind: 'party',
      name: 'Sarasota County Republican Party',
    });

    const rawOffices: readonly BOffice[] = [
      rowOffice('fl-broward-dem-a003', {
        jurisdiction_key: browardDem.source_key,
        district_key: 'precinct:FL:12011:A003',
        office_type_id: 'party-precinct-committee',
        title:
          'Broward County Democratic Party Precinct Committeeman and Committeewoman, Precinct A003',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('fl-broward-rep-x018', {
        jurisdiction_key: browardRep.source_key,
        district_key: 'precinct:FL:12011:X018',
        office_type_id: 'party-precinct-committee',
        title:
          'Broward County Republican Party Precinct Committeeman and Committeewoman, Precinct X018',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('fl-broward-rep-state', {
        jurisdiction_key: browardRep.source_key,
        district_key: `county_approx:${browardRep.source_key}`,
        office_type_id: 'party-committee',
        title: 'Broward County Republican Party State Committeeman and Committeewoman',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('fl-sarasota-rep-128', {
        jurisdiction_key: sarasotaRep.source_key,
        district_key: 'tiger:vtd:12115000128',
        office_type_id: 'party-precinct-committee',
        title:
          'Sarasota County Republican Party Precinct Committeeman and Committeewoman, Precinct 128',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
      rowOffice('fl-sarasota-rep-state', {
        jurisdiction_key: sarasotaRep.source_key,
        district_key: `county_approx:${sarasotaRep.source_key}`,
        office_type_id: 'party-committee',
        title: 'Sarasota County Republican Party State Committeeman and Committeewoman',
        seats: 1,
        partisan: true,
        placeholder: true,
      }),
    ];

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
    const offices = rawOffices.map(bodyOfficeOf);
    const forUnit = (key: string) => offices.filter((o) => o.jurisdictionKey === key);

    // Broward SOE PDF row attaches cleanly to precinct:FL:12011:A003.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman, Precinct A003',
        seat: 'A003',
        unitName: browardDem.name,
        unitOffices: forUnit(browardDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'fl-broward-dem-a003', seat: 'A003' });

    // Broward ENR precinct row attaches cleanly to precinct:FL:12011:X018.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct X018',
        unitName: browardRep.name,
        unitOffices: forUnit(browardRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'fl-broward-rep-x018', seat: 'Precinct X018' });

    // Broward and Sarasota ENR state committee rows seat cleanly on the countywide Republican party-committee office.
    expect(
      matchPartyOffice({
        officeTitle: 'State Committeewoman',
        seat: 'State Committeewoman',
        unitName: browardRep.name,
        unitOffices: forUnit(browardRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'fl-broward-rep-state', seat: 'State Committeewoman' });
    expect(
      matchPartyOffice({
        officeTitle: 'State Committeeman',
        seat: 'State Committeeman',
        unitName: sarasotaRep.name,
        unitOffices: forUnit(sarasotaRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'fl-sarasota-rep-state', seat: 'State Committeeman' });

    // Non-Broward Sarasota ENR numeric precinct row matches Precinct 128 and is HELD because
    // Sarasota's district is still an unverified 2020 tiger:vtd boundary.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct 128',
        unitName: sarasotaRep.name,
        unitOffices: forUnit(sarasotaRep.source_key),
        records,
      }),
    ).toEqual({ listed: 'precinct_vtd_unverified', matchedSlug: 'fl-sarasota-rep-128' });
  });

  it('matches Kansas Unified School Districts by unique 3-digit USD number when state and Census names differ', () => {
    const ksSchoolUnits = [
      {
        source_key: 'census:127541',
        kind: 'school_district' as const,
        name: 'ERIE-ST PAUL UNIFIED SCHOOL DISTRICT 101',
        state: 'KS',
      },
      {
        source_key: 'census:179605',
        kind: 'school_district' as const,
        name: 'RAWLINGS COUNTY UNIFIED SCHOOL DISTRICT 105',
        state: 'KS',
      },
      {
        source_key: 'census:201835',
        kind: 'school_district' as const,
        name: 'WAKEENEY UNIFIED SCHOOL DISTRICT 208',
        state: 'KS',
      },
      {
        source_key: 'census:105286',
        kind: 'school_district' as const,
        name: 'ANTHONY HARPER UNIFIED SCHOOL DISTRICT 361',
        state: 'KS',
      },
      {
        source_key: 'census:116664',
        kind: 'school_district' as const,
        name: 'YATES CENTER UNIFIED SCHOOL DISTRICT 366',
        state: 'KS',
      },
      {
        source_key: 'census:116625',
        kind: 'school_district' as const,
        name: 'LINDSBORG UNIFIED SCHOOL DISTRICT 400',
        state: 'KS',
      },
      {
        source_key: 'census:179566',
        kind: 'school_district' as const,
        name: 'GARDNER-EDGERTON-ANTIOCH SCHOOL DISTRICT 231',
        state: 'KS',
      },
      {
        source_key: 'census:179600',
        kind: 'school_district' as const,
        name: 'JOHNSON COUNTY COMMUNITY COLLEGE',
        state: 'KS',
      },
    ];

    expect(
      matchDirectoryUnit(
        { unit_name: 'Erie-Galesburg Unified School District 101', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBe('census:127541');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Rawlins County Unified School District 105', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBe('census:179605');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Trego County Unified School District 208', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBe('census:201835');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Gardner Edgerton Unified School District 231', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBe('census:179566');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Chaparral Schools Unified School District 361',
          unit_kind: 'school_district',
        },
        ksSchoolUnits,
      ),
    ).toBe('census:105286');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Woodson Unified School District 366', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBe('census:116664');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Smoky Valley Unified School District 400', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBe('census:116625');
    // Unmatched USD number must still return null (never binds to a community college or wrong district).
    expect(
      matchDirectoryUnit(
        { unit_name: 'Unknown Unified School District 999', unit_kind: 'school_district' },
        ksSchoolUnits,
      ),
    ).toBeNull();
    // Non-Kansas school districts must not use the Kansas USD number fallback.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Alpha Unified School District 101', unit_kind: 'school_district' },
        [
          {
            source_key: 'census:999101',
            kind: 'school_district',
            name: 'BETA UNIFIED SCHOOL DISTRICT 101',
            state: 'NE',
          },
        ],
      ),
    ).toBeNull();
  });

  it('matches Idaho 2024 precincts first (Ada renumbering, Twin Falls, Latah, Gem, Bonner, numbered rural counties) without false positives', () => {
    const adaDem: DirectoryUnitRef = {
      source_key: 'party:ID:16001:democratic',
      kind: 'party',
      name: 'Ada County Democratic Party',
      state: 'ID',
    };
    const twinFallsRep: DirectoryUnitRef = {
      source_key: 'party:ID:16083:republican',
      kind: 'party',
      name: 'Twin Falls County Republican Party',
      state: 'ID',
    };
    const latahDem: DirectoryUnitRef = {
      source_key: 'party:ID:16057:democratic',
      kind: 'party',
      name: 'Latah County Democratic Party',
      state: 'ID',
    };
    const gemRep: DirectoryUnitRef = {
      source_key: 'party:ID:16045:republican',
      kind: 'party',
      name: 'Gem County Republican Party',
      state: 'ID',
    };
    const bonnerRep: DirectoryUnitRef = {
      source_key: 'party:ID:16017:republican',
      kind: 'party',
      name: 'Bonner County Republican Party',
      state: 'ID',
    };
    const powerRep: DirectoryUnitRef = {
      source_key: 'party:ID:16077:republican',
      kind: 'party',
      name: 'Power County Republican Party',
      state: 'ID',
    };
    const nezPerceDem: DirectoryUnitRef = {
      source_key: 'party:ID:16069:democratic',
      kind: 'party',
      name: 'Nez Perce County Democratic Party',
      state: 'ID',
    };
    const bearLakeRep: DirectoryUnitRef = {
      source_key: 'party:ID:16007:republican',
      kind: 'party',
      name: 'Bear Lake County Republican Party',
      state: 'ID',
    };

    const rawOffices = [
      // Ada: both 2024 precinct:ID:16001:1401 AND legacy 2020 tiger:vtd:16001011401 present; 2024 MUST win first!
      rowOffice('id-ada-2024-1401', {
        jurisdiction_key: adaDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16001:1401',
        title: 'Ada County Democratic Party Precinct Committeeman, Precinct 1401',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-ada-2020-1401', {
        jurisdiction_key: adaDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:16001011401',
        title: 'Ada County Democratic Party Precinct Committeeman, Precinct 1401',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-ada-2024-1001', {
        jurisdiction_key: adaDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16001:1001',
        title: 'Ada County Democratic Party Precinct Committeeman, Precinct 1001',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      // Twin Falls 2024 short codes
      rowOffice('id-tf-tf01', {
        jurisdiction_key: twinFallsRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16083:TF01',
        title: 'Twin Falls County Republican Party Precinct Committeeman, Precinct TF01',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-tf-tf02', {
        jurisdiction_key: twinFallsRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16083:TF02',
        title: 'Twin Falls County Republican Party Precinct Committeeman, Precinct TF02',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-tf-b1', {
        jurisdiction_key: twinFallsRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16083:B1',
        title: 'Twin Falls County Republican Party Precinct Committeeman, Precinct B1',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-tf-ca', {
        jurisdiction_key: twinFallsRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16083:CA',
        title: 'Twin Falls County Republican Party Precinct Committeeman, Precinct CA',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      // Latah 2024 codes
      rowOffice('id-latah-01-moscow', {
        jurisdiction_key: latahDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16057:01_MOSCOW',
        title: 'Latah County Democratic Party Precinct Committeeman, Precinct 01 MOSCOW',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-latah-22-harvard', {
        jurisdiction_key: latahDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16057:22_HARVARD',
        title: 'Latah County Democratic Party Precinct Committeeman, Precinct 22 HARVARD',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-latah-31-cora', {
        jurisdiction_key: latahDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16057:31_CORA',
        title: 'Latah County Democratic Party Precinct Committeeman, Precinct 31 CORA',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      // Gem County 2024 labels with minor spelling differences
      rowOffice('id-gem-03', {
        jurisdiction_key: gemRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16045:03_BUTTERVIEW',
        title: 'Gem County Republican Party Precinct Committeeman, Precinct 03 BUTTERVIEW',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-gem-06', {
        jurisdiction_key: gemRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16045:06_EMMERSON',
        title: 'Gem County Republican Party Precinct Committeeman, Precinct 06 EMMERSON',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-gem-12', {
        jurisdiction_key: gemRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16045:12_SWEET_MOUNTOUR',
        title: 'Gem County Republican Party Precinct Committeeman, Precinct 12 SWEET/MOUNTOUR',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      // Bonner 2024 labels
      rowOffice('id-bonner-clag', {
        jurisdiction_key: bonnerRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16017:CLAG',
        title: 'Bonner County Republican Party Precinct Committeeman, Precinct CLAG',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-bonner-wpr', {
        jurisdiction_key: bonnerRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16017:WEST_PRIEST_RIVER',
        title: 'Bonner County Republican Party Precinct Committeeman, Precinct WEST PRIEST RIVER',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      // Power / Nez Perce / Bear Lake pure-numeric 2024 codes
      rowOffice('id-power-001', {
        jurisdiction_key: powerRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16077:001',
        title: 'Power County Republican Party Precinct Committeeman, Precinct 001',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-np-31', {
        jurisdiction_key: nezPerceDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16069:31',
        title: 'Nez Perce County Democratic Party Precinct Committeeman, Precinct 31',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('id-bl-01', {
        jurisdiction_key: bearLakeRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:ID:16007:01',
        title: 'Bear Lake County Republican Party Precinct Committeeman, Precinct 01',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
    ];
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
    const forUnit = (uk: string) =>
      rawOffices.filter((o) => o.jurisdiction_key === uk).map(bodyOfficeOf);

    // Ada: 2024 precinct wins ahead of overlapping 2020 VTD!
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct 1401',
        unitName: adaDem.name,
        unitOffices: forUnit(adaDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-ada-2024-1401', seat: 'Precinct 1401' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct 1001',
        unitName: adaDem.name,
        unitOffices: forUnit(adaDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-ada-2024-1001', seat: 'Precinct 1001' });

    // Twin Falls explicit alias table; disagreeing numbers never match.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Twin Falls 1',
        unitName: twinFallsRep.name,
        unitOffices: forUnit(twinFallsRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-tf-tf01', seat: 'Precinct Twin Falls 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Buhl 1',
        unitName: twinFallsRep.name,
        unitOffices: forUnit(twinFallsRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-tf-b1', seat: 'Precinct Buhl 1' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Castleford',
        unitName: twinFallsRep.name,
        unitOffices: forUnit(twinFallsRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-tf-ca', seat: 'Precinct Castleford' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Twin Falls 3',
        unitName: twinFallsRep.name,
        unitOffices: forUnit(twinFallsRep.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Latah explicit alias table; MOS22 MUST NOT match 22 HARVARD.
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct MOS01',
        unitName: latahDem.name,
        unitOffices: forUnit(latahDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-latah-01-moscow', seat: 'Precinct MOS01' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct COR31',
        unitName: latahDem.name,
        unitOffices: forUnit(latahDem.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-latah-31-cora', seat: 'Precinct COR31' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct MOS22',
        unitName: latahDem.name,
        unitOffices: forUnit(latahDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Gem, Bonner, and Power
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct 03-Butteview',
        unitName: gemRep.name,
        unitOffices: forUnit(gemRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-gem-03', seat: 'Precinct 03-Butteview' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct 06-Emerson',
        unitName: gemRep.name,
        unitOffices: forUnit(gemRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-gem-06', seat: 'Precinct 06-Emerson' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct 12-Sweet',
        unitName: gemRep.name,
        unitOffices: forUnit(gemRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-gem-12', seat: 'Precinct 12-Sweet' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Clagstone',
        unitName: bonnerRep.name,
        unitOffices: forUnit(bonnerRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-bonner-clag', seat: 'Precinct Clagstone' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct West Priest River Valley',
        unitName: bonnerRep.name,
        unitOffices: forUnit(bonnerRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-bonner-wpr', seat: 'Precinct West Priest River Valley' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct First',
        unitName: powerRep.name,
        unitOffices: forUnit(powerRep.source_key),
        records,
      }),
    ).toEqual({ slug: 'id-power-001', seat: 'Precinct First' });

    // County-wide numbered batch (Nez Perce) vs mixed unnumbered rural county (Bear Lake).
    expect(isNumberedPrecinctBatch(['Precinct Culdesac 31', 'Precinct Gifford 30'])).toBe(true);
    expect(
      isNumberedPrecinctBatch(['Precinct Bailey Creek', 'Precinct Bern', 'Precinct Montpelier #1']),
    ).toBe(false);
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Culdesac 31',
        unitName: nezPerceDem.name,
        unitOffices: forUnit(nezPerceDem.source_key),
        records,
        allowTrailingNumericMatch: true,
      }),
    ).toEqual({ slug: 'id-np-31', seat: 'Precinct Culdesac 31' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Precinct Montpelier #1',
        unitName: bearLakeRep.name,
        unitOffices: forUnit(bearLakeRep.source_key),
        records,
        allowTrailingNumericMatch: false,
      }),
    ).toEqual({ listed: 'seat_unknown' });
  });

  it('matches Ohio 2024 precincts with party-word stripping, runs alias learner strictly last, and reports failed precinct labels', () => {
    expect(aliasLearnerSplit('BAZ B')).toEqual({ place: 'BAZ', code: 'B' });
    expect(aliasLearnerSplit('BAZETTA TWP B')).toEqual({ place: 'BAZETTA', code: 'B' });
    expect(aliasLearnerSplit('Republican Central Committee - KET 1-A')).toEqual({
      place: 'KET',
      code: '1-A',
    });

    const trumbullAliases = learnPrecinctPlaceAliases(
      ['BAZ B', 'BAZ C', 'GIR 1A', 'HUB 2C', 'HUB A', 'BLOOMF'],
      [
        'BAZETTA TWP B',
        'BAZETTA TWP C',
        'GIRARD CITY 1A',
        'HUBBARD CITY 2C',
        'HUBBARD TWP A',
        'BLOOMFIELD TWP',
      ],
    );
    expect(trumbullAliases.get('BAZ')).toBe('BAZETTA');
    expect(trumbullAliases.get('GIR')).toBe('GIRARD');
    expect(trumbullAliases.get('HUB')).toBe('HUBBARD');
    expect(trumbullAliases.get('BLOOMF')).toBe('BLOOMFIELD');

    const trumbullDem: BJurisdiction = {
      source_key: 'party:OH:39155:democratic',
      kind: 'party',
      name: 'Trumbull County Democratic Party',
      state: 'OH',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const ottawaDem: BJurisdiction = {
      ...trumbullDem,
      source_key: 'party:OH:39123:democratic',
      name: 'Ottawa County Democratic Party',
    };
    const sanduskyRep: BJurisdiction = {
      ...trumbullDem,
      source_key: 'party:OH:39143:republican',
      name: 'Sandusky County Republican Party',
    };
    const cuyahogaDem: BJurisdiction = {
      ...trumbullDem,
      source_key: 'party:OH:39035:democratic',
      name: 'Cuyahoga County Democratic Party',
    };

    const rawOffices = [
      rowOffice('oh-trumbull-baz-b', {
        jurisdiction_key: trumbullDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39155:BAZETTA_TWP_B',
        title:
          'Trumbull County Democratic Party County Central Committee Member, Precinct BAZETTA TWP B',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('oh-trumbull-baz-c', {
        jurisdiction_key: trumbullDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39155:BAZETTA_TWP_C',
        title:
          'Trumbull County Democratic Party County Central Committee Member, Precinct BAZETTA TWP C',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('oh-trumbull-hub-2c', {
        jurisdiction_key: trumbullDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39155:HUBBARD_CITY_2C',
        title:
          'Trumbull County Democratic Party County Central Committee Member, Precinct HUBBARD CITY 2C',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('oh-trumbull-hub-a', {
        jurisdiction_key: trumbullDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39155:HUBBARD_TWP_A',
        title:
          'Trumbull County Democratic Party County Central Committee Member, Precinct HUBBARD TWP A',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('oh-ottawa-danbury-1', {
        jurisdiction_key: ottawaDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39123:DANBURY_1_MARBLEHEAD',
        title:
          'Ottawa County Democratic Party County Central Committee Member, Precinct DANBURY 1 (MARBLEHEAD)',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('oh-sandusky-gibsonburg-a', {
        jurisdiction_key: sanduskyRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39143:GIBSONBURG_A',
        title:
          'Sandusky County Republican Party County Central Committee Member, Precinct GIBSONBURG A',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('oh-cuyahoga-warrensville-5a', {
        jurisdiction_key: cuyahogaDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:OH:39035:WARRENSVILLE_HTS_-05-A',
        title:
          'Cuyahoga County Democratic Party County Central Committee Member, Precinct WARRENSVILLE HTS -05-A',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
    ];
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
    const offices = rawOffices.map(bodyOfficeOf);

    const placed = placeDirectoryRows({
      rows: [
        holderFrom({
          directory: 'oh-trumbull-central-committee',
          unit: { state: 'OH', kind: null, name: trumbullDem.name, county: 'Trumbull County' },
          officeTitle: 'Member of County Central Committee',
          seat: 'BAZ B',
          holder: syntheticHolder('Avery Trumbull', 'Avery', 'Trumbull'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://boe.co.trumbull.oh.gov/test',
          quote: 'BAZ B … Avery Trumbull',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'oh-trumbull-central-committee',
          unit: { state: 'OH', kind: null, name: trumbullDem.name, county: 'Trumbull County' },
          officeTitle: 'Member of County Central Committee',
          seat: 'HUB 2C',
          holder: syntheticHolder('Morgan Hubbard', 'Morgan', 'Hubbard'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://boe.co.trumbull.oh.gov/test',
          quote: 'HUB 2C … Morgan Hubbard',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'oh-trumbull-central-committee',
          unit: { state: 'OH', kind: null, name: trumbullDem.name, county: 'Trumbull County' },
          officeTitle: 'Member of County Central Committee',
          seat: 'HUB A',
          holder: syntheticHolder('Casey Twp', 'Casey', 'Twp'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://boe.co.trumbull.oh.gov/test',
          quote: 'HUB A … Casey Twp',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'oh-trumbull-central-committee',
          unit: { state: 'OH', kind: null, name: trumbullDem.name, county: 'Trumbull County' },
          officeTitle: 'Member of County Central Committee',
          seat: 'BAZ Z',
          holder: syntheticHolder('Quinn Unmatched', 'Quinn', 'Unmatched'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://boe.co.trumbull.oh.gov/test',
          quote: 'BAZ Z … Quinn Unmatched',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'oh-ottawa-central-committee',
          unit: { state: 'OH', kind: null, name: ottawaDem.name, county: 'Ottawa County' },
          officeTitle: 'County Central Committee Member',
          seat: 'Democratic Central Committee - Danbury 1',
          holder: syntheticHolder('Jordan Ottawa', 'Jordan', 'Ottawa'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://boe.ottawa.oh.gov/test',
          quote: 'Danbury 1 … Jordan Ottawa',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'oh-sandusky-central-committee',
          unit: { state: 'OH', kind: null, name: sanduskyRep.name, county: 'Sandusky County' },
          officeTitle: 'County Central Committee Member',
          seat: '(Write-In) Gibsonburg Vill A',
          holder: syntheticHolder('Taylor Sandusky', 'Taylor', 'Sandusky'),
          party: 'republican',
          selection: 'elected',
          sourceUrl: 'https://sanduskycountyoh.gov/test',
          quote: 'Gibsonburg Vill A … Taylor Sandusky',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'oh-cuyahoga-democratic-central-committee',
          unit: { state: 'OH', kind: null, name: cuyahogaDem.name, county: 'Cuyahoga County' },
          officeTitle: 'Democratic County Central Committee Member',
          seat: 'Warrensville Heights-05-A',
          holder: syntheticHolder('Riley Cuyahoga', 'Riley', 'Cuyahoga'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://app.enhancedvoting.com/test',
          quote: 'Warrensville Heights-05-A … Riley Cuyahoga',
          readOn: TODAY,
        }),
      ],
      units: [trumbullDem, ottawaDem, sanduskyRep, cuyahogaDem],
      offices,
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['oh-trumbull-baz-b', 'Avery Trumbull'],
      ['oh-trumbull-hub-2c', 'Morgan Hubbard'],
      ['oh-trumbull-hub-a', 'Casey Twp'],
      ['oh-ottawa-danbury-1', 'Jordan Ottawa'],
      ['oh-sandusky-gibsonburg-a', 'Taylor Sandusky'],
      ['oh-cuyahoga-warrensville-5a', 'Riley Cuyahoga'],
    ]);
    // Run report explicitly counts precinct labels that still fail (`BAZ Z`).
    expect(placed.counts['precinct_label_failed']).toBe(1);
    const trumbullTel = placed.telemetry.find(
      (t) => t.directory === 'oh-trumbull-central-committee',
    );
    expect(trumbullTel?.failedPrecinctLabels).toBe(1);
    expect(trumbullTel?.topUnmatchedSeats).toEqual([{ value: 'BAZ Z', count: 1 }]);
  });

  it('matches Kansas Wyandotte short codes, Sedgwick ELVIS codes, and Johnson ward-0 VTD labels', () => {
    const wyandotteDem: BJurisdiction = {
      source_key: 'party:KS:20209:democratic',
      kind: 'party',
      name: 'Wyandotte County Democratic Party',
      state: 'KS',
      census_id: null,
      parent_key: 'county:20209',
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const sedgwickRep: BJurisdiction = {
      ...wyandotteDem,
      source_key: 'party:KS:20173:republican',
      name: 'Sedgwick County Republican Party',
      parent_key: 'county:20173',
    };
    const johnsonRep: BJurisdiction = {
      ...wyandotteDem,
      source_key: 'party:KS:20091:republican',
      name: 'Johnson County Republican Party',
      parent_key: 'county:20091',
    };

    const rawOffices = [
      rowOffice('ks-wy-bs01-01', {
        jurisdiction_key: wyandotteDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:20209000010',
        title:
          'Wyandotte County Democratic Party Precinct Committee Member, Precinct Bonner Springs Ward 1 Precinct 1',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('ks-wy-ed02-01', {
        jurisdiction_key: wyandotteDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:20209000020',
        title:
          'Wyandotte County Democratic Party Precinct Committee Member, Precinct Edwardsville Precinct 2',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('ks-wy-dw01-01', {
        jurisdiction_key: wyandotteDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:20209000030',
        title:
          'Wyandotte County Democratic Party Precinct Committee Member, Precinct Delaware Township 1',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('ks-wy-kc14-16', {
        jurisdiction_key: wyandotteDem.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:20209000040',
        title:
          'Wyandotte County Democratic Party Precinct Committee Member, Precinct Kansas City Ward 14 Precinct 16',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('ks-sg-db346', {
        jurisdiction_key: sedgwickRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:KS:20173:DB346',
        title: 'Sedgwick County Republican Party Precinct Committee Member, Precinct DB346',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('ks-sg-101', {
        jurisdiction_key: sedgwickRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'precinct:KS:20173:101',
        title: 'Sedgwick County Republican Party Precinct Committee Member, Precinct 101',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('ks-jo-aubry-06', {
        jurisdiction_key: johnsonRep.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:20091000010',
        title:
          'Johnson County Republican Party Precinct Committee Member, Precinct Aubry Township 0-06 Voting District',
        seats: 2,
        partisan: true,
        placeholder: false,
      }),
    ];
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
    const offices = rawOffices.map(bodyOfficeOf);

    const placed = placeDirectoryRows({
      rows: [
        holderFrom({
          directory: 'ks-wyandotte-precinct-committee',
          unit: { state: 'KS', kind: null, name: wyandotteDem.name, county: 'Wyandotte County' },
          officeTitle: 'Precinct Committeewoman',
          seat: 'BS01-01',
          holder: syntheticHolder('Avery Bonner', 'Avery', 'Bonner'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://www.wycovotes.org/test.pdf',
          quote: 'BS01-01 … Avery Bonner',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-wyandotte-precinct-committee',
          unit: { state: 'KS', kind: null, name: wyandotteDem.name, county: 'Wyandotte County' },
          officeTitle: 'Precinct Committeeman',
          seat: 'ED02-01',
          holder: syntheticHolder('Morgan Edwards', 'Morgan', 'Edwards'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://www.wycovotes.org/test.pdf',
          quote: 'ED02-01 … Morgan Edwards',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-wyandotte-precinct-committee',
          unit: { state: 'KS', kind: null, name: wyandotteDem.name, county: 'Wyandotte County' },
          officeTitle: 'Precinct Committeeman',
          seat: 'DW01-01',
          holder: syntheticHolder('Casey Delaware', 'Casey', 'Delaware'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://www.wycovotes.org/test.pdf',
          quote: 'DW01-01 … Casey Delaware',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-wyandotte-precinct-committee',
          unit: { state: 'KS', kind: null, name: wyandotteDem.name, county: 'Wyandotte County' },
          officeTitle: 'Precinct Committeewoman',
          seat: 'KC14-16',
          holder: syntheticHolder('Jordan Kansas', 'Jordan', 'Kansas'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://www.wycovotes.org/test.pdf',
          quote: 'KC14-16 … Jordan Kansas',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-wyandotte-precinct-committee',
          unit: { state: 'KS', kind: null, name: wyandotteDem.name, county: 'Wyandotte County' },
          officeTitle: 'Precinct Committeeman',
          seat: 'KC14-17',
          holder: syntheticHolder('Quinn Split', 'Quinn', 'Split'),
          party: 'democratic',
          selection: 'elected',
          sourceUrl: 'https://www.wycovotes.org/test.pdf',
          quote: 'KC14-17 … Quinn Split',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-sedgwick-precinct-committee',
          unit: { state: 'KS', kind: null, name: sedgwickRep.name, county: 'Sedgwick County' },
          officeTitle: 'Precinct Committeeman',
          seat: 'KS173000DB346',
          holder: syntheticHolder('Taylor Derby', 'Taylor', 'Derby'),
          party: 'republican',
          selection: 'elected',
          sourceUrl: 'https://www.sedgwickcounty.org/test.pdf',
          quote: 'KS173000DB346 … Taylor Derby',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-sedgwick-precinct-committee',
          unit: { state: 'KS', kind: null, name: sedgwickRep.name, county: 'Sedgwick County' },
          officeTitle: 'Precinct Committeewoman',
          seat: 'Precinct 101',
          holder: syntheticHolder('Riley Wichita', 'Riley', 'Wichita'),
          party: 'republican',
          selection: 'elected',
          sourceUrl: 'https://www.sedgwickcounty.org/test.pdf',
          quote: 'Precinct 101 … Riley Wichita',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ks-johnson-precinct-committee',
          unit: { state: 'KS', kind: null, name: johnsonRep.name, county: 'Johnson County' },
          officeTitle: 'Precinct Committeeman',
          seat: 'Aubry Township Precinct 06',
          holder: syntheticHolder('Parker Aubry', 'Parker', 'Aubry'),
          party: 'republican',
          selection: 'elected',
          sourceUrl: 'https://results.jocoelection.org/test',
          quote: 'Aubry Township Precinct 06 … Parker Aubry',
          readOn: TODAY,
        }),
      ],
      units: [wyandotteDem, sedgwickRep, johnsonRep],
      offices,
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    // Wyandotte short codes and Johnson ward-0 labels match their exact 2020 VTD offices
    // (held as precinct_vtd_unverified on 2020 boundaries), while post-2020 split KC14-17 fails closed.
    const forUnit = (key: string) => offices.filter((o) => o.jurisdictionKey === key);
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeewoman',
        seat: 'BS01-01',
        unitName: wyandotteDem.name,
        unitOffices: forUnit(wyandotteDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'precinct_vtd_unverified', matchedSlug: 'ks-wy-bs01-01' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'ED02-01',
        unitName: wyandotteDem.name,
        unitOffices: forUnit(wyandotteDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'precinct_vtd_unverified', matchedSlug: 'ks-wy-ed02-01' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'DW01-01',
        unitName: wyandotteDem.name,
        unitOffices: forUnit(wyandotteDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'precinct_vtd_unverified', matchedSlug: 'ks-wy-dw01-01' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeewoman',
        seat: 'KC14-16',
        unitName: wyandotteDem.name,
        unitOffices: forUnit(wyandotteDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'precinct_vtd_unverified', matchedSlug: 'ks-wy-kc14-16' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'KC14-17',
        unitName: wyandotteDem.name,
        unitOffices: forUnit(wyandotteDem.source_key),
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: 'Aubry Township Precinct 06',
        unitName: johnsonRep.name,
        unitOffices: forUnit(johnsonRep.source_key),
        records,
      }),
    ).toEqual({ listed: 'precinct_vtd_unverified', matchedSlug: 'ks-jo-aubry-06' });

    // Sedgwick uses its current 2026 official precinct map (precinct:KS:20173:*) so rows seat directly.
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ks-sg-db346', 'Taylor Derby'],
      ['ks-sg-101', 'Riley Wichita'],
    ]);
    expect(placed.counts['precinct_vtd_unverified']).toBe(5);
    expect(placed.counts['precinct_label_failed']).toBe(1);
  });

  it('matches Connecticut elected town board families and routes selectmen vs council on dual-body towns', () => {
    const townUnit = 'census:161508';
    const boards = [
      rowOffice('ct-pz', {
        jurisdiction_key: townUnit,
        office_type_id: 'township-officer',
        title: 'Planning and zoning commission member, Andover town',
        seats: 5,
        placeholder: false,
      }),
      rowOffice('ct-zba', {
        jurisdiction_key: townUnit,
        office_type_id: 'township-officer',
        title: 'Zoning board of appeals member, Andover town',
        seats: 5,
        placeholder: false,
      }),
      rowOffice('ct-lib', {
        jurisdiction_key: townUnit,
        office_type_id: 'township-officer',
        title: 'Library board member, Andover town',
        seats: 6,
        placeholder: false,
      }),
      rowOffice('ct-pf', {
        jurisdiction_key: townUnit,
        office_type_id: 'township-officer',
        title: 'Police and fire commission member, Andover town',
        seats: 6,
        placeholder: false,
      }),
      rowOffice('ct-sw', {
        jurisdiction_key: townUnit,
        office_type_id: 'township-officer',
        title: 'Sewer and water commission member, Andover town',
        seats: 6,
        placeholder: false,
      }),
    ];
    const records = new Map(
      boards.map((o) => [o.slug, { title: o.title, placeholder: o.placeholder }]),
    );
    const unitOffices = boards.map(bodyOfficeOf);

    for (const [officeTitle, expectedSlug] of [
      ['Planning and Zoning Commission Member', 'ct-pz'],
      ['Zoning Board of Appeals Member', 'ct-zba'],
      ['Library Board Member', 'ct-lib'],
      ['Police and Fire Commission Member', 'ct-pf'],
      ['Sewer and Water Commission Member', 'ct-sw'],
    ] as const) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle,
          seat: null,
          unitName: 'Andover town',
          unitOffices,
          records,
        }),
        officeTitle,
      ).toEqual({ slug: expectedSlug, seat: null });
    }

    // Dual-body CT towns (e.g., New Canaan, East Hartford) route Selectman / First Selectman to
    // township-board and Council Member to city-council.
    const dualOffices = [{ officeTypeId: 'township-board' }, { officeTypeId: 'city-council' }];
    expect(townshipBodyOfficeTypes(dualOffices, 'Council Member')).toEqual(['city-council']);
    expect(townshipBodyOfficeTypes(dualOffices, 'First Selectman')).toEqual(['township-board']);
    expect(townshipBodyOfficeTypes(dualOffices, 'Selectman')).toEqual(['township-board']);
  });

  it('matches same-county school districts by stripping only trailing municipal suffixes while never stripping county or crossing conflicting classes', () => {
    expect(schoolDistrictMunicipalSuffixKey('Belleville Town School District')).toEqual({
      key: 'belleville',
      suffixes: new Set(['town']),
    });
    expect(schoolDistrictMunicipalSuffixKey('Allendale Borough School District')).toEqual({
      key: 'allendale',
      suffixes: new Set(['borough']),
    });
    expect(schoolDistrictMunicipalSuffixKey('Cherry Hill Township School District')).toEqual({
      key: 'cherry hill',
      suffixes: new Set(['township']),
    });
    expect(schoolDistrictMunicipalSuffixKey('Ridgewood Village School District')).toEqual({
      key: 'ridgewood',
      suffixes: new Set(['village']),
    });
    expect(schoolDistrictMunicipalSuffixKey('Orange City Township School District')).toEqual({
      key: 'orange',
      suffixes: new Set(['city', 'township']),
    });
    expect(schoolDistrictMunicipalSuffixKey('City of Orange School District')).toEqual({
      key: 'orange',
      suffixes: new Set(['city']),
    });
    // Never strip `county` or `parish`, and never strip a leading place word.
    expect(schoolDistrictMunicipalSuffixKey('Atlantic County School District')).toEqual({
      key: '',
      suffixes: new Set(),
    });
    expect(schoolDistrictMunicipalSuffixKey('Washington County School District')).toEqual({
      key: '',
      suffixes: new Set(),
    });
    expect(schoolDistrictMunicipalSuffixKey('City View Independent School District')).toEqual({
      key: 'city view',
      suffixes: new Set(),
    });

    const units: readonly DirectoryUnitRef[] = [
      { source_key: 'census:34001', kind: 'county', name: 'Atlantic County', state: 'NJ' },
      { source_key: 'census:34003', kind: 'county', name: 'Bergen County', state: 'NJ' },
      { source_key: 'census:34007', kind: 'county', name: 'Camden County', state: 'NJ' },
      { source_key: 'census:34013', kind: 'county', name: 'Essex County', state: 'NJ' },
      { source_key: 'census:34015', kind: 'county', name: 'Gloucester County', state: 'NJ' },
      { source_key: 'census:34017', kind: 'county', name: 'Hudson County', state: 'NJ' },
      { source_key: 'census:34025', kind: 'county', name: 'Monmouth County', state: 'NJ' },
      {
        source_key: 'census:210616',
        kind: 'school_district',
        name: 'Belleville Town School District',
        state: 'NJ',
        county: 'Essex County',
      },
      {
        source_key: 'census:160427',
        kind: 'school_district',
        name: 'Orange City Township School District',
        state: 'NJ',
        county: 'Essex County',
      },
      {
        source_key: 'census:203431',
        kind: 'school_district',
        name: 'Allendale Borough School District',
        state: 'NJ',
        county: 'Bergen County',
      },
      {
        source_key: 'census:203433',
        kind: 'school_district',
        name: 'Garfield City School District',
        state: 'NJ',
        county: 'Bergen County',
      },
      {
        source_key: 'census:181251',
        kind: 'school_district',
        name: 'Ridgewood Village School District',
        state: 'NJ',
        county: 'Bergen County',
      },
      {
        source_key: 'census:181279',
        kind: 'school_district',
        name: 'Cherry Hill Township School District',
        state: 'NJ',
        county: 'Camden County',
      },
      {
        source_key: 'census:121415',
        kind: 'school_district',
        name: 'West New York Town School District',
        state: 'NJ',
        county: 'Hudson County',
      },
      {
        source_key: 'census:181223',
        kind: 'school_district',
        name: 'Atlantic City School District',
        state: 'NJ',
        county: 'Atlantic County',
      },
      {
        source_key: 'census:181300',
        kind: 'school_district',
        name: 'Harrison Township School District',
        state: 'NJ',
        county: 'Gloucester County',
      },
      // Same-county pair sharing base name (`Berlin Borough` + `Berlin Township`).
      {
        source_key: 'census:181265',
        kind: 'school_district',
        name: 'Berlin Borough School District',
        state: 'NJ',
        county: 'Camden County',
      },
      {
        source_key: 'census:181266',
        kind: 'school_district',
        name: 'Berlin Township School District',
        state: 'NJ',
        county: 'Camden County',
      },
      // Regional vs municipal pair in the same county (`Freehold Regional` without `Freehold Borough`).
      {
        source_key: 'census:181340',
        kind: 'school_district',
        name: 'Freehold Regional School District',
        state: 'NJ',
        county: 'Monmouth County',
      },
    ];

    // All 5 municipal-type suffixes match uniquely when both sides give the same county.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Belleville Public School District',
          unit_kind: 'school_district',
          unit_county: 'Essex',
        },
        units,
      ),
    ).toBe('census:210616');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Allendale Public School District',
          unit_kind: 'school_district',
          unit_county: 'Bergen',
        },
        units,
      ),
    ).toBe('census:203431');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Cherry Hill School District',
          unit_kind: 'school_district',
          unit_county: 'Camden',
        },
        units,
      ),
    ).toBe('census:181279');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Ridgewood Public School District',
          unit_kind: 'school_district',
          unit_county: 'Bergen',
        },
        units,
      ),
    ).toBe('census:181251');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Orange School District',
          unit_kind: 'school_district',
          unit_county: 'Essex',
        },
        units,
      ),
    ).toBe('census:160427');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'City of Orange School District',
          unit_kind: 'school_district',
          unit_county: 'Essex',
        },
        units,
      ),
    ).toBe('census:160427');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'West New York School District',
          unit_kind: 'school_district',
          unit_county: 'Hudson',
        },
        units,
      ),
    ).toBe('census:121415');
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Garfield School District',
          unit_kind: 'school_district',
          unit_county: 'Bergen',
        },
        units,
      ),
    ).toBe('census:203433');

    // Never strip `county` — `Atlantic County School District` must never land on `Atlantic City`.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Atlantic County School District',
          unit_kind: 'school_district',
          unit_county: 'Atlantic',
        },
        units,
      ),
    ).toBeNull();

    // Ambiguous same-county stem (`Berlin School District`) is refused.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Berlin School District',
          unit_kind: 'school_district',
          unit_county: 'Camden',
        },
        units,
      ),
    ).toBeNull();

    // Conflicting municipal suffixes (`Berlin Borough` when only `Berlin Township` exists) are refused.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Berlin Borough School District',
          unit_kind: 'school_district',
          unit_county: 'Camden',
        },
        units.filter((u) => u.source_key !== 'census:181265'),
      ),
    ).toBeNull();

    // Never cross between a municipal district and a regional district when the municipal unit is absent.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Freehold Borough School District',
          unit_kind: 'school_district',
          unit_county: 'Monmouth',
        },
        units,
      ),
    ).toBeNull();

    // Never match across counties (even adjacent counties) via municipal-suffix stripping.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Belleville Public School District',
          unit_kind: 'school_district',
          unit_county: 'Bergen',
        },
        units,
      ),
    ).toBeNull();
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Harrison School District',
          unit_kind: 'school_district',
          unit_county: 'Hudson',
        },
        units,
      ),
    ).toBeNull();
  });

  it('keeps governing-body seats when a town name contains park, water, light, or harbor while still rejecting real side boards', () => {
    // Winter Park, Oak Park, Menlo Park, and Watertown city councils keep their seats.
    expect(
      classifyDirectoryRole(
        {
          office_title: 'City Commissioner',
          body_name: 'Winter Park City Commission',
          role: null,
          unit_name: 'Winter Park',
        },
        'city',
        'FL',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Village Trustee',
          body_name: 'Oak Park Village Board',
          role: null,
          unit_name: 'Oak Park village',
        },
        'city',
        'IL',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Menlo Park City Council Member',
          body_name: 'Menlo Park City Council',
          role: null,
          unit_name: 'Menlo Park city',
        },
        'city',
        'CA',
      ),
    ).toBe('member');

    // Real park/water/harbor side boards in Winter Park still get no council seat.
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Commissioner',
          body_name: 'Winter Park Parks and Recreation Board',
          role: null,
          unit_name: 'Winter Park',
        },
        'city',
        'FL',
      ),
    ).toBeNull();
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Commissioner',
          body_name: 'Park Board',
          role: null,
          unit_name: 'Winter Park',
        },
        'city',
        'FL',
      ),
    ).toBeNull();
  });

  it('places Vermont Assistant Judges and Justices of the Peace while rejecting non-principal assistant titles', () => {
    const countyUnit = 'census:135927';
    const sheriff = rowOffice('vt-chittenden-county-sheriff', {
      jurisdiction_key: countyUnit,
      office_type_id: 'sheriff',
      title: 'Chittenden County Sheriff',
      seats: 1,
      placeholder: false,
    });
    const statesAttorney = rowOffice('vt-chittenden-county-states-attorney', {
      jurisdiction_key: countyUnit,
      office_type_id: 'district-attorney',
      title: "Chittenden County State's Attorney",
      seats: 1,
      placeholder: false,
    });
    const highBailiff = rowOffice('vt-chittenden-county-high-bailiff', {
      jurisdiction_key: countyUnit,
      office_type_id: 'county-row-other',
      title: 'Chittenden County High Bailiff',
      seats: 1,
      placeholder: false,
    });
    const assistantJudge = rowOffice('vt-chittenden-county-assistant-judge', {
      jurisdiction_key: countyUnit,
      office_type_id: 'trial-judge',
      title: 'Chittenden County Assistant Judge',
      seats: 2,
      placeholder: false,
    });
    const probateJudge = rowOffice('vt-chittenden-county-probate-judge', {
      jurisdiction_key: countyUnit,
      office_type_id: 'trial-judge',
      title: 'Chittenden County Probate Judge',
      seats: 1,
      placeholder: false,
    });
    const sizedJp = rowOffice('vt-justice-of-the-peace-colchester-town', {
      jurisdiction_key: 'census:176600',
      office_type_id: 'trial-judge',
      title: 'Justice of the peace, Colchester town',
      seats: 15,
      placeholder: false,
    });
    const placeholderJp = rowOffice('vt-justice-of-the-peace-victory-town', {
      jurisdiction_key: 'census:176700',
      office_type_id: 'trial-judge',
      title: 'Justice of the peace, Victory town',
      seats: 1,
      placeholder: true,
    });
    const countyOffices = [sheriff, statesAttorney, highBailiff, assistantJudge, probateJudge].map(
      bodyOfficeOf,
    );
    const records = new Map(
      [
        sheriff,
        statesAttorney,
        highBailiff,
        assistantJudge,
        probateJudge,
        sizedJp,
        placeholderJp,
      ].map((o) => [o.slug, { title: o.title, placeholder: o.placeholder }]),
    );

    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Assistant Judge',
        seat: null,
        unitName: 'Chittenden County',
        unitOffices: countyOffices,
        records,
      }),
    ).toEqual({ matches: [{ slug: assistantJudge.slug, seat: null }] });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'High Bailiff',
        seat: null,
        unitName: 'Chittenden County',
        unitOffices: countyOffices,
        records,
      }),
    ).toEqual({ slug: highBailiff.slug, seat: null });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice of the Peace',
        seat: null,
        unitName: 'Colchester town',
        unitOffices: [bodyOfficeOf(sizedJp)],
        records,
      }),
    ).toEqual({ slug: sizedJp.slug, seat: null });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice of the Peace',
        seat: null,
        unitName: 'Victory town',
        unitOffices: [bodyOfficeOf(placeholderJp)],
        records,
      }),
    ).toEqual({ slug: placeholderJp.slug, seat: null });

    for (const rejected of [
      'Acting Assistant Judge',
      'Former Assistant Judge',
      'Deputy Assistant Judge',
      'Assistant Judge-Elect',
      'Assistant District Attorney',
      'Assistant Sheriff',
      'Assistant Town Clerk',
    ]) {
      expect(
        matchCanonicalRowOfficers({
          officeTitle: rejected,
          seat: null,
          unitName: 'Chittenden County',
          unitOffices: countyOffices,
          records,
        }),
        rejected,
      ).toBeNull();
    }
  });

  it('places Massachusetts elected town boards onto their own offices and never onto the Select Board', () => {
    const unitKey = 'census:166540';
    const unitName = 'Milton town';
    const makeBoard = (slug: string, title: string, seats: number, type = 'township-officer') =>
      rowOffice(slug, {
        jurisdiction_key: unitKey,
        office_type_id: type,
        title,
        seats,
        body_size: seats,
      });

    const recordsList = [
      makeBoard('ma-milton-select-board', 'Milton town Select Board', 5, 'township-board'),
      makeBoard('ma-milton-planning-board', 'Milton town Planning Board', 5),
      makeBoard('ma-milton-board-of-assessors', 'Milton town Board of Assessors', 3),
      makeBoard('ma-milton-board-of-health', 'Milton town Board of Health', 3),
      makeBoard('ma-milton-library-trustees', 'Milton town Library Trustees', 9),
      makeBoard('ma-milton-constable', 'Milton town Constable', 4),
      makeBoard('ma-milton-park-commission', 'Milton town Park Commission', 3),
      makeBoard('ma-milton-cemetery-commission', 'Milton town Cemetery Commission', 5),
      makeBoard('ma-milton-water-commission', 'Milton town Water Commission', 3),
      makeBoard('ma-milton-sewer-commission', 'Milton town Sewer Commission', 5),
      makeBoard('ma-milton-light-board', 'Milton town Municipal Light Board', 3),
      makeBoard('ma-milton-dpw', 'Milton town Board of Public Works', 3),
      makeBoard('ma-milton-trust-funds', 'Milton town Commissioners of Trust Funds', 3),
      makeBoard('ma-milton-tax-collector', 'Milton town Tax Collector', 1),
      makeBoard('ma-milton-highway-surveyor', 'Milton town Highway Surveyor', 1),
    ];
    const unitOffices = recordsList.map((o) => ({
      slug: o.slug,
      jurisdictionKey: o.jurisdiction_key,
      officeTypeId: o.office_type_id,
      seats: o.seats,
      label: null,
      seatOrder: null,
    }));
    const records = new Map(recordsList.map((o) => [o.slug, o]));

    const cases: readonly (readonly [string, string])[] = [
      ['Planning Board Member', 'ma-milton-planning-board'],
      ['Assessor', 'ma-milton-board-of-assessors'],
      ['Board of Assessors Member', 'ma-milton-board-of-assessors'],
      ['Board of Health Member', 'ma-milton-board-of-health'],
      ['Public Library Trustee', 'ma-milton-library-trustees'],
      ['Constable', 'ma-milton-constable'],
      ['Park Commissioner', 'ma-milton-park-commission'],
      ['Recreation and Parks Commissioner', 'ma-milton-park-commission'],
      ['Cemetery Trustee', 'ma-milton-cemetery-commission'],
      ['Water Commissioner', 'ma-milton-water-commission'],
      ['Sewer Commissioner', 'ma-milton-sewer-commission'],
      ['Municipal Light Board Member', 'ma-milton-light-board'],
      ['Board of Public Works Member', 'ma-milton-dpw'],
      ['Commissioner of Trust Funds', 'ma-milton-trust-funds'],
      ['Tax Collector', 'ma-milton-tax-collector'],
      ['Highway Surveyor', 'ma-milton-highway-surveyor'],
    ];

    for (const [officeTitle, expectedSlug] of cases) {
      // Never classified onto Select Board.
      expect(
        classifyDirectoryRole(
          { office_title: officeTitle, body_name: null, role: null },
          'township',
          'MA',
          unitName,
        ),
        officeTitle,
      ).toBeNull();
      // Matches the exact modeled town board office.
      const matched = matchCanonicalRowOfficer({
        officeTitle,
        role: null,
        seat: null,
        unitName,
        unitOffices,
        records,
      });
      expect(matched !== null && 'slug' in matched ? matched.slug : null, officeTitle).toBe(
        expectedSlug,
      );
    }
  });

  it('enforces Connecticut single-seat order-of-trust hold rules and classifies RTM/Borough governing bodies', () => {
    expect(ctOneSeatTrustRank('special_election')).toBeGreaterThan(
      ctOneSeatTrustRank('ct_opm_ceos'),
    );
    expect(ctOneSeatTrustRank('ct_opm_ceos')).toBeGreaterThan(
      ctOneSeatTrustRank('certified_result'),
    );
    expect(ctOneSeatTrustRank('certified_result')).toBeGreaterThan(
      ctOneSeatTrustRank('ct_sots_register'),
    );

    // Blocks a 2023 winner who lost in Nov 2025 from being reinstated by the older State Register.
    expect(
      shouldHoldCtRegisterOneSeatRow({
        candidate: { first: 'Robert', last: 'McGarry' },
        candidateSource: 'ct_sots_register',
        authoritative: {
          first: 'Alice',
          last: 'New',
          source: 'certified_result',
          asOf: '2025-11-04',
        },
        defeatedPriorWinners: [{ first: 'Robert', last: 'McGarry' }],
      }),
    ).toEqual({ hold: true, reason: 'defeated_prior_winner' });

    // Blocks any different Register name when Nov 4, 2025 certified results name another winner.
    expect(
      shouldHoldCtRegisterOneSeatRow({
        candidate: { first: 'Third', last: 'Person' },
        candidateSource: 'ct_sots_register',
        authoritative: {
          first: 'Official',
          last: 'Winner',
          source: 'certified_result',
          asOf: '2025-11-04',
        },
      }),
    ).toEqual({ hold: true, reason: 'superseded_by_official_result' });

    // Blocks an older certified result when a later OPM CEO listing or special election supersedes it.
    expect(
      shouldHoldCtRegisterOneSeatRow({
        candidate: { first: 'Official', last: 'Winner' },
        candidateSource: 'certified_result',
        authoritative: {
          first: 'Special',
          last: 'Successor',
          source: 'special_election',
          asOf: '2026-04-07',
        },
      }),
    ).toEqual({ hold: true, reason: 'superseded_by_higher_trust_source' });

    // Permits Register row when it agrees with the official winner or has no conflicting higher-trust source.
    expect(
      shouldHoldCtRegisterOneSeatRow({
        candidate: { first: 'Jeffrey', last: 'Maguire' },
        candidateSource: 'ct_sots_register',
        authoritative: {
          first: 'Jeffrey',
          last: 'Maguire',
          source: 'certified_result',
          asOf: '2025-11-04',
        },
      }),
    ).toEqual({ hold: false });

    // Recognizes CT Representative Town Meeting, Board of Representatives, Borough Burgesses, and Borough Clerk.
    expect(
      classifyDirectoryRole(
        {
          office_title: 'Representative Town Meeting Member',
          body_name: 'Representative Town Meeting',
          role: null,
        },
        'township',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'Member', body_name: 'Board of Representatives', role: null },
        'city',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'Burgess', body_name: 'Board of Burgesses', role: null },
        'city',
      ),
    ).toBe('member');
    expect(canonicalRowOfficerFamily('Borough Clerk')).toBe('county_clerk');
    expect(canonicalRowOfficerFamily('Borough Treasurer')).toBe('treasurer');
  });

  it('matches Arizona 2024 numbered precincts (Maricopa/Pima) and New Jersey 2024 Ward-00 election districts', () => {
    const azMaricopaOffices = [
      {
        slug: 'az-maricopa-rep-0159',
        jurisdictionKey: 'party:AZ:04013:republican',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'az-maricopa-rep-0374',
        jurisdictionKey: 'party:AZ:04013:republican',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
    ];
    const azMaricopaRecords = new Map([
      [
        'az-maricopa-rep-0159',
        {
          title: 'Maricopa County Republican Party Precinct Committeeman, Precinct 0159',
          district_key: 'precinct:AZ:04013:0159',
          seats: 1,
          body_size: null,
          placeholder: true,
        },
      ],
      [
        'az-maricopa-rep-0374',
        {
          title: 'Maricopa County Republican Party Precinct Committeeman, Precinct 0374',
          district_key: 'precinct:AZ:04013:0374',
          seats: 1,
          body_size: null,
          placeholder: true,
        },
      ],
    ]);
    expect(
      matchPartyOffice({
        officeTitle: 'Precinct Committeeman',
        seat: '0159: ACACIA',
        unitName: 'Maricopa County Republican Party',
        unitOffices: azMaricopaOffices,
        records: azMaricopaRecords,
      }),
    ).toEqual({ slug: 'az-maricopa-rep-0159', seat: '0159: ACACIA' });

    const njAtlanticOffices = [
      {
        slug: 'nj-atlantic-dem-eht-22',
        jurisdictionKey: 'party:NJ:34001:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'nj-atlantic-dem-sp-1-2',
        jurisdictionKey: 'party:NJ:34001:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
    ];
    const njAtlanticRecords = new Map([
      [
        'nj-atlantic-dem-eht-22',
        {
          title:
            'Atlantic County Democratic Party County Committee Member, Precinct Egg Harbor Township Ward 00 District 22',
          district_key: 'precinct:NJ:34001:Egg_Harbor_Township_Ward_00_District_22',
          seats: 1,
          body_size: null,
          placeholder: true,
        },
      ],
      [
        'nj-atlantic-dem-sp-1-2',
        {
          title:
            'Atlantic County Democratic Party County Committee Member, Precinct Somers Point City Ward 01 District 02',
          district_key: 'precinct:NJ:34001:Somers_Point_City_Ward_01_District_02',
          seats: 1,
          body_size: null,
          placeholder: true,
        },
      ],
    ]);
    expect(
      matchPartyOffice({
        officeTitle: 'County Committee Member',
        seat: 'Egg Harbor Township District 22',
        unitName: 'Atlantic County Democratic Party',
        unitOffices: njAtlanticOffices,
        records: njAtlanticRecords,
      }),
    ).toEqual({ slug: 'nj-atlantic-dem-eht-22', seat: 'Egg Harbor Township District 22' });
    expect(
      matchPartyOffice({
        officeTitle: 'County Committee Member',
        seat: 'Somers Point Ward 1 District 2',
        unitName: 'Atlantic County Democratic Party',
        unitOffices: njAtlanticOffices,
        records: njAtlanticRecords,
      }),
    ).toEqual({ slug: 'nj-atlantic-dem-sp-1-2', seat: 'Somers Point Ward 1 District 2' });
  });

  it('normalizes inverted "<Name>, City/Town/Village of" strings in directoryPlaceKey', () => {
    expect(directoryPlaceKey('Bonifay, City of')).toBe('bonifay');
    expect(directoryPlaceKey('City of Bonifay')).toBe('bonifay');
    expect(directoryPlaceKey('Havana, Town of')).toBe('havana');
    expect(directoryPlaceKey('Bal Harbour, Village of')).toBe('balharbour');
    expect(directoryPlaceKey('St. Augustine, City of')).toBe('staugustine');
  });
});
