// Wyoming's results contest map: federal and statewide contests of the Secretary of State's
// official precinct-by-precinct workbooks (`wy-sos-results`), plus county, municipal, school,
// college, and special-district local title normalization for county canvass papers. Legislative
// districts stay in `legislative-contest.ts` (which enforces post-2021 maps and Senate stagger).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/wy-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const FEDERAL_AND_STATEWIDE: Readonly<Record<string, string>> = {
  'united states senator': 'United States Senator',
  'u.s. senator': 'United States Senator',
  'united states representative': 'United States Representative',
  'u.s. representative': 'United States Representative',
  'u.s. representative in congress': 'United States Representative',
  'united states representative in congress': 'United States Representative',
  governor: 'Governor',
  'secretary of state': 'Secretary of State',
  'wyoming secretary of state': 'Secretary of State',
  'state auditor': 'State Auditor',
  'wyoming state auditor': 'State Auditor',
  'state treasurer': 'State Treasurer',
  'wyoming state treasurer': 'State Treasurer',
  'superintendent of public instruction': 'Superintendent of Public Instruction',
  'wyoming superintendent of public instruction': 'Superintendent of Public Instruction',
};

export type WyLocalTitleParsed = {
  readonly officeTypeId: string;
  readonly unitKind: 'county' | 'city' | 'school_district' | 'special_district';
  readonly unitName: string;
  readonly districtLabel: string | null;
  readonly shortTerm: boolean;
  readonly termYears: 2 | 4 | null;
  readonly disambiguator: string | null;
};

const ROMAN_WARD: Readonly<Record<string, string>> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
};

function cleanCountyName(county: string | null | undefined): string {
  return (county ?? '')
    .replace(/\s+County$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeTitleSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Parses a Wyoming county-canvass local contest heading into its canonical unit, office type,
 * optional ward/subdistrict label, and explicit `2YR` unexpired-term marker (keeping 2-year
 * unexpired contests distinct from regular 4-year seats).
 */
export function parseWyLocalContestTitle(
  rawTitle: string,
  reportingCounty?: string | null,
): WyLocalTitleParsed | null {
  const collapsed = rawTitle.replace(/\s+/gu, ' ').trim();
  if (collapsed === '') return null;

  const isTwoYear = /(?:^|[\s\-/(])2\s*-?\s*YR\b|\b2[- ]?YEAR\b|\bUNEXPIRED\b/iu.test(collapsed);
  const isFourYear = !isTwoYear && /(?:^|[\s\-/(])4\s*-?\s*YR\b|\b4[- ]?YEAR\b/iu.test(collapsed);
  const termYears: 2 | 4 | null = isTwoYear ? 2 : isFourYear ? 4 : null;

  const strippedTerm = collapsed
    .replace(/(?:[\s-]+)?(?:2|4)\s*-?\s*YR\b/giu, '')
    .replace(/\s*\(?(?:UNEXPIRED(?:\s+TERM)?|SHORT\s+TERM)\)?/giu, '')
    .replace(/\s+/gu, ' ')
    .replace(/[\s-]+$/u, '')
    .trim();

  const county = cleanCountyName(reportingCounty);

  // 1. Countywide offices (Big Horn, Park, Niobrara, Crook, Sheridan, Sweetwater forms)
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)?COMMISSIONERS?$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'county-commission',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'Board of County Commissioners',
        };
  }
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)?CORONER$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'county-row-other',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'Coroner',
        };
  }
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)(?:AND\s+PROSECUTING\s+)?ATTORNEY$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'district-attorney',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'County and Prosecuting Attorney',
        };
  }
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)?SHERIFF$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'sheriff',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'Sheriff',
        };
  }
  if (
    /^(?:CLERK\s+OF\s+(?:THE\s+)?(?:DISTRICT\s+)?COURT|DIST(?:RICT)?\s+COURT\s+CLERK)$/iu.test(
      strippedTerm,
    )
  ) {
    return county === ''
      ? null
      : {
          officeTypeId: 'county-row-other',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'Clerk of District Court',
        };
  }
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)?CLERK$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'county-clerk',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'County Clerk',
        };
  }
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)?TREASURER$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'county-treasurer',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'Treasurer',
        };
  }
  if (/^(?:(?:COUNTY|CNTY|CO\.?)\s+)?ASSESSOR$/iu.test(strippedTerm)) {
    return county === ''
      ? null
      : {
          officeTypeId: 'county-assessor',
          unitKind: 'county',
          unitName: `${county} County`,
          districtLabel: null,
          shortTerm: isTwoYear,
          termYears,
          disambiguator: 'Assessor',
        };
  }

  // 2. Municipal Mayor forms: "TOWN OF BASIN MAYOR", "MAYOR TOWN OF MEETEETSE", "MAYOR GREEN RIVER", "SUNDANCE MAYOR"
  const mayorPrefixTown = /^MAYOR\s+(?:TOWN|CITY)\s+OF\s+(?<unit>.+)$/iu.exec(strippedTerm);
  if (mayorPrefixTown?.groups?.['unit']) {
    return {
      officeTypeId: 'mayor',
      unitKind: 'city',
      unitName: mayorPrefixTown.groups['unit'].trim(),
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Mayor',
    };
  }
  const mayorTownPrefix = /^(?:TOWN|CITY)\s+OF\s+(?<unit>.+?)\s+MAYOR$/iu.exec(strippedTerm);
  if (mayorTownPrefix?.groups?.['unit']) {
    return {
      officeTypeId: 'mayor',
      unitKind: 'city',
      unitName: mayorTownPrefix.groups['unit'].trim(),
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Mayor',
    };
  }
  const mayorBarePrefix = /^MAYOR\s+(?<unit>[A-Za-z][A-Za-z .'-]+)$/iu.exec(strippedTerm);
  if (mayorBarePrefix?.groups?.['unit']) {
    return {
      officeTypeId: 'mayor',
      unitKind: 'city',
      unitName: mayorBarePrefix.groups['unit'].trim(),
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Mayor',
    };
  }
  const mayorSuffix = /^(?<unit>[A-Za-z][A-Za-z .'-]+?)\s+MAYOR$/iu.exec(strippedTerm);
  if (mayorSuffix?.groups?.['unit']) {
    return {
      officeTypeId: 'mayor',
      unitKind: 'city',
      unitName: mayorSuffix.groups['unit'].trim(),
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Mayor',
    };
  }

  // 3. Municipal Council forms with optional Ward:
  // "COUNCIL MEMBER CITY OF CODY WARD 1", "CITY COUNCIL GREEN RIVER WARD II",
  // "COUNCIL MEMBER TOWN OF FRANNIE", "TOWN OF BASIN COUNCIL", "TOWN COUNCIL SUPERIOR",
  // "SUNDANCE COUNCIL MEMBER", "SHERIDAN CITY COUNCIL"
  const wardExtract = /\s+WARD\s+(?<ward>[IVX]+|\d+)$/iu.exec(strippedTerm);
  const rawWard = wardExtract?.groups?.['ward']?.toUpperCase() ?? null;
  const wardLabel = rawWard === null ? null : `Ward ${ROMAN_WARD[rawWard] ?? rawWard}`;
  const withoutWard =
    wardExtract !== null ? strippedTerm.slice(0, wardExtract.index).trim() : strippedTerm;

  const councilMemberOf =
    /^(?:CITY\s+|TOWN\s+)?COUNCIL(?:\s+MEMBER)?\s+(?:TOWN|CITY)\s+OF\s+(?<unit>.+)$/iu.exec(
      withoutWard,
    );
  if (councilMemberOf?.groups?.['unit']) {
    return {
      officeTypeId: 'city-council',
      unitKind: 'city',
      unitName: councilMemberOf.groups['unit'].trim(),
      districtLabel: wardLabel,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Council',
    };
  }
  const townOfCouncil = /^(?:TOWN|CITY)\s+OF\s+(?<unit>.+?)\s+COUNCIL(?:\s+MEMBER)?$/iu.exec(
    withoutWard,
  );
  if (townOfCouncil?.groups?.['unit']) {
    return {
      officeTypeId: 'city-council',
      unitKind: 'city',
      unitName: townOfCouncil.groups['unit'].trim(),
      districtLabel: wardLabel,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Council',
    };
  }
  const councilPrefixPlace = /^(?:CITY|TOWN)\s+COUNCIL\s+(?<unit>[A-Za-z][A-Za-z .'-]+)$/iu.exec(
    withoutWard,
  );
  if (councilPrefixPlace?.groups?.['unit']) {
    return {
      officeTypeId: 'city-council',
      unitKind: 'city',
      unitName: councilPrefixPlace.groups['unit'].trim(),
      districtLabel: wardLabel,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Council',
    };
  }
  const placeCouncilSuffix =
    /^(?<unit>[A-Za-z][A-Za-z .'-]+?)\s+(?:(?:CITY|TOWN)\s+)?COUNCIL(?:\s+MEMBER)?$/iu.exec(
      withoutWard,
    );
  if (placeCouncilSuffix?.groups?.['unit']) {
    return {
      officeTypeId: 'city-council',
      unitKind: 'city',
      unitName: placeCouncilSuffix.groups['unit'].trim(),
      districtLabel: wardLabel,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Council',
    };
  }

  // 4. Community college short names & full names (NWC, WWC, Sheridan Community College)
  const nwcMatch = /^NWC\s+TRUSTEE(?:\s+(?<area>.+))?$/iu.exec(strippedTerm);
  if (nwcMatch !== null) {
    return {
      officeTypeId: 'community-college-board',
      unitKind: 'special_district',
      unitName: 'Northwest College',
      districtLabel: nwcMatch.groups?.['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const wwcMatch = /^WWC\s+(?<area>.+?)(?:\s+TRUSTEE)?$/iu.exec(strippedTerm);
  if (wwcMatch !== null) {
    return {
      officeTypeId: 'community-college-board',
      unitKind: 'special_district',
      unitName: 'Western Wyoming Community College',
      districtLabel: wwcMatch.groups?.['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const collegeMatch = /^(?<unit>.+?COMMUNITY\s+COLLEGE)\s+TRUSTEE(?:\s+(?<area>.+))?$/iu.exec(
    strippedTerm,
  );
  if (collegeMatch?.groups?.['unit']) {
    return {
      officeTypeId: 'community-college-board',
      unitKind: 'special_district',
      unitName: collegeMatch.groups['unit'].trim(),
      districtLabel: collegeMatch.groups['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }

  // 5. School district short names (CCSD, NCSD 1, SW SCHOOL DIST #1/#2, BIG HORN / PARK / SHERIDAN CO SCH DIST)
  const ccsdMatch = /^CCSD\s*-\s*(?<area>.+?)\s+TRUSTEE$/iu.exec(strippedTerm);
  if (ccsdMatch !== null) {
    return {
      officeTypeId: 'school-board',
      unitKind: 'school_district',
      unitName: 'Crook County School District 1',
      districtLabel: ccsdMatch.groups?.['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const ncsdMatch = /^NCSD\s+#?(?<num>\d+)\s+(?:TTEE|TRUSTEE)(?:\s+(?<area>.+))?$/iu.exec(
    strippedTerm,
  );
  if (ncsdMatch?.groups?.['num']) {
    return {
      officeTypeId: 'school-board',
      unitKind: 'school_district',
      unitName: `Niobrara County School District ${ncsdMatch.groups['num']}`,
      districtLabel: ncsdMatch.groups['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const swSchoolMatch = /^SW\s+SCHOOL\s+DIST(?:RICT)?\s+#?(?<num>\d+)(?:\s+(?<area>.+))?$/iu.exec(
    strippedTerm,
  );
  if (swSchoolMatch?.groups?.['num']) {
    const area = swSchoolMatch.groups['area']?.replace(/\bTRUSTEE\b/iu, '').trim() || null;
    return {
      officeTypeId: 'school-board',
      unitKind: 'school_district',
      unitName: `Sweetwater County School District ${swSchoolMatch.groups['num']}`,
      districtLabel: area,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const genSchoolMatch =
    /^(?<prefix>.+?)\s+(?:CO\.?\s+|COUNTY\s+)?SCH(?:OOL)?\s+DIST(?:RICT)?\s+(?:NO\.?\s*|#)?(?<num>\d+)\s+TRUSTEE(?:\s+(?<area>.+))?$/iu.exec(
      strippedTerm,
    );
  if (genSchoolMatch?.groups?.['prefix'] && genSchoolMatch.groups['num']) {
    const base = genSchoolMatch.groups['prefix'].replace(/\s+(?:CO\.?|COUNTY)$/iu, '').trim();
    return {
      officeTypeId: 'school-board',
      unitKind: 'school_district',
      unitName: `${base} County School District ${genSchoolMatch.groups['num']}`,
      districtLabel: genSchoolMatch.groups['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }

  // 6. Special district abbreviations (CCMSD, CCNRD, CCSCSD, NCHD, LSR CONS. DISTRICT)
  if (/^CCMSD\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'hospital-district-board',
      unitKind: 'special_district',
      unitName: 'Crook County Medical Services District',
      districtLabel: strippedTerm.replace(/^CCMSD\s*-?\s*|\s*TRUSTEE$/giu, '').trim() || null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  if (/^CCNRD\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'soil-water-conservation-board',
      unitKind: 'special_district',
      unitName: 'Crook County Natural Resource District',
      districtLabel: strippedTerm.replace(/^CCNRD\s*-?\s*/iu, '').trim() || null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Supervisors',
    };
  }
  if (/^CCSCSD\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'special-district-other',
      unitKind: 'special_district',
      unitName: 'Crook County Senior Citizens Service District',
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  if (/^NCHD\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'hospital-district-board',
      unitKind: 'special_district',
      unitName: 'Niobrara County Hospital District',
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  if (/^LSR\s+CONS\.?\s+DISTRICT\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'soil-water-conservation-board',
      unitKind: 'special_district',
      unitName: 'Little Snake River Conservation District',
      districtLabel: strippedTerm.replace(/^LSR\s+CONS\.?\s+DISTRICT\s*/iu, '').trim() || null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Supervisors',
    };
  }

  // 7. Conservation districts
  const consLeadSeat = /^(?<seat>RURAL|URBAN|AT-?LARGE)\s+(?<unit>.+?)\s+CONSERV(?:ATION)?$/iu.exec(
    strippedTerm,
  );
  if (consLeadSeat?.groups?.['unit']) {
    return {
      officeTypeId: 'soil-water-conservation-board',
      unitKind: 'special_district',
      unitName: `${consLeadSeat.groups['unit'].trim()} Conservation District`,
      districtLabel: consLeadSeat.groups['seat']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Supervisors',
    };
  }
  if (/^CONS\.?\s+DIST\.?\s+SUPERVISOR/iu.test(strippedTerm) && county !== '') {
    const seat =
      strippedTerm.replace(/^CONS\.?\s+DIST\.?\s+SUPERVISOR\s*-?\s*/iu, '').trim() || null;
    return {
      officeTypeId: 'soil-water-conservation-board',
      unitKind: 'special_district',
      unitName: `${county} County Conservation District`,
      districtLabel: seat,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Supervisors',
    };
  }
  const consSuffix =
    /^(?<unit>.+?)\s+(?:CONSERV(?:ATION)?\s+DIST(?:RICT)?|CON)\s+(?<seat>RURAL|URBAN|AT[- ]LARGE)(?:\s+SUPERVISOR)?$/iu.exec(
      strippedTerm,
    );
  if (consSuffix?.groups?.['unit']) {
    return {
      officeTypeId: 'soil-water-conservation-board',
      unitKind: 'special_district',
      unitName: `${consSuffix.groups['unit'].trim()} Conservation District`,
      districtLabel: consSuffix.groups['seat']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Supervisors',
    };
  }

  // 8. Fire protection districts (including county-prefixed and cross-county Park/Big Horn fire)
  const fireDirLead =
    /^(?:DISTRICT\s+)?DIRECTOR(?:\s+(?<seat>\d+))?\s+(?<unit>.*FIRE(?:\s+PROTECTION|\s+CONTROL)?\s+DIST(?:RICT)?(?:\s+#?\d+)?)$/iu.exec(
      strippedTerm,
    );
  if (fireDirLead?.groups?.['unit']) {
    const rawUnit = fireDirLead.groups['unit'].trim();
    const unitName =
      /^FIRE\b/iu.test(rawUnit) && county !== '' ? `${county} County ${rawUnit}` : rawUnit;
    return {
      officeTypeId: 'fire-district-board',
      unitKind: 'special_district',
      unitName,
      districtLabel: fireDirLead.groups['seat'] ? `Director ${fireDirLead.groups['seat']}` : null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board',
    };
  }
  const fireUnitLead =
    /^(?<unit>.*FIRE(?:\s+PROTECTION|\s+CONTROL)?\s+DIST(?:RICT)?(?:\.?)(?:\s+#?\d+)?)(?:\s+DIRECTOR(?:\s+(?<seat>\d+))?)?$/iu.exec(
      strippedTerm,
    );
  if (fireUnitLead?.groups?.['unit']) {
    const rawUnit = fireUnitLead.groups['unit'].replace(/\.$/u, '').trim();
    const unitName =
      /^(?:FIRE|RURAL\s+FIRE)\b/iu.test(rawUnit) && county !== ''
        ? `${county} County ${rawUnit}`
        : rawUnit;
    return {
      officeTypeId: 'fire-district-board',
      unitKind: 'special_district',
      unitName,
      districtLabel: fireUnitLead.groups['seat'] ? `Director ${fireUnitLead.groups['seat']}` : null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board',
    };
  }

  // 9. Hospital & Rural Healthcare districts
  const hospLeadTrustee =
    /^TRUSTEE(?:\s+(?<area>AT-?LARGE))?\s+(?<unit>.+?(?:HOSPITAL|HEALTH(?:CARE)?))$/iu.exec(
      strippedTerm,
    );
  if (hospLeadTrustee?.groups?.['unit']) {
    return {
      officeTypeId: 'hospital-district-board',
      unitKind: 'special_district',
      unitName: `${hospLeadTrustee.groups['unit'].trim()} District`,
      districtLabel: hospLeadTrustee.groups['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const hospUnitLead =
    /^(?<unit>.+?(?:HSP\s+DIST|HOSPITAL\s+DIST(?:RICT)?|RURAL\s+HEALTH(?:CARE)?(?:\s+DIST(?:RICT)?)?(?:\s+\d+)?))(?:\s+TRUSTEES?(?:\s+(?<area>.+))?)?$/iu.exec(
      strippedTerm,
    );
  if (hospUnitLead?.groups?.['unit']) {
    return {
      officeTypeId: 'hospital-district-board',
      unitKind: 'special_district',
      unitName: hospUnitLead.groups['unit'].replace(/\bHSP\s+DIST\b/iu, 'Hospital District').trim(),
      districtLabel: hospUnitLead.groups['area']?.trim() ?? null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }

  // 10. Cemetery, Museum (including MUSUEM typo), Senior Citizen Service, Water/Sewer, Improvement
  const cemLeadTrustee = /^TRUSTEE\s+(?<unit>.+?\s+CEMETERY)$/iu.exec(strippedTerm);
  if (cemLeadTrustee?.groups?.['unit']) {
    return {
      officeTypeId: 'special-district-other',
      unitKind: 'special_district',
      unitName: `${cemLeadTrustee.groups['unit'].trim()} District`,
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const cemUnitLead = /^(?<unit>.+?\s+CEMETERY\s+DIST(?:RICT)?)(?:\s+TRUSTEE)?$/iu.exec(
    strippedTerm,
  );
  if (cemUnitLead?.groups?.['unit']) {
    return {
      officeTypeId: 'special-district-other',
      unitKind: 'special_district',
      unitName: cemUnitLead.groups['unit'].trim(),
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const museumLead =
    /^(?:DISTRICT\s+DIRECTOR\s+)?(?<unit>.+?)\s+MUS(?:EU|UE)M(?:\s+TRUSTEE)?$/iu.exec(strippedTerm);
  if (museumLead?.groups?.['unit']) {
    return {
      officeTypeId: 'special-district-other',
      unitKind: 'special_district',
      unitName: `${museumLead.groups['unit'].trim()} Museum District`,
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  if (/^MUSEUM\s+TRUSTEE$/iu.test(strippedTerm) && county !== '') {
    return {
      officeTypeId: 'special-district-other',
      unitKind: 'special_district',
      unitName: `${county} County Museum District`,
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board of Trustees',
    };
  }
  const seniorMatch =
    /^(?:(?<prefix>.+?)\s+)?(?:SNR|SR\.?|SENIOR)\s+CITIZENS?\s+S(?:E|R)R?V(?:I?C)?E?\s+DIST\.?(?:\s+(?:TRUSTEE|TTEE)(?:\s+(?<area>.+))?)?$/iu.exec(
      strippedTerm,
    );
  if (seniorMatch !== null) {
    const prefix =
      seniorMatch.groups?.['prefix']?.trim() || (county !== '' ? `${county} County` : '');
    if (prefix !== '') {
      return {
        officeTypeId: 'special-district-other',
        unitKind: 'special_district',
        unitName: `${prefix} Senior Citizen Service District`,
        districtLabel: seniorMatch.groups?.['area']?.trim() ?? null,
        shortTerm: isTwoYear,
        termYears,
        disambiguator: 'Board of Trustees',
      };
    }
  }
  if (/\b(?:WATER\s+AND\s+SEWER|W&S\s+DISTRICT|SEWER\s+DISTRICT)\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'water-district-board',
      unitKind: 'special_district',
      unitName: strippedTerm.replace(/\bW&S\b/iu, 'Water and Sewer').trim(),
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board',
    };
  }
  if (/\bIMPROVEMENT(?:\s+SERVICE)?\s+DISTRICT\b/iu.test(strippedTerm)) {
    return {
      officeTypeId: 'special-district-other',
      unitKind: 'special_district',
      unitName: strippedTerm,
      districtLabel: null,
      shortTerm: isTwoYear,
      termYears,
      disambiguator: 'Board',
    };
  }

  return null;
}

/**
 * Resolves a Wyoming county/municipal/district contest against `parse.offices` when a single
 * office matches its parsed office type and unit name (preserving `2YR` unexpired distinction).
 */
export function resolveWyLocalOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'WY') return null;
  const parsed = parseWyLocalContestTitle(row.office_text, row.jurisdiction_text);
  if (parsed === null) return null;

  const targetUnitSlug = normalizeTitleSlug(parsed.unitName);
  const candidates = parse.offices.filter((office) => {
    if (office.officeTypeId !== parsed.officeTypeId) return false;
    const slug = office.slug.toLowerCase();
    if (!slug.includes(targetUnitSlug)) return false;
    if (
      parsed.officeTypeId === 'county-row-other' &&
      parsed.disambiguator !== null &&
      !office.title.toLowerCase().includes(parsed.disambiguator.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  if (candidates.length === 1) {
    return candidates[0]?.slug ?? null;
  }
  return null;
}

/** The slug of the one Wyoming federal, statewide, or county-canvass local office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'WY') {
    return null;
  }
  if (row.district_text === null && row.jurisdiction_text === null) {
    const text = normaliseOfficeText(row.office_text);
    const canonical = FEDERAL_AND_STATEWIDE[text];
    if (canonical !== undefined) {
      const placed = resolveFilingOffice({ ...row, office_text: canonical }, parse);
      if (placed !== null || canonical !== 'United States Senator') {
        return placed;
      }
      return senateSeatOfYear(row, parse);
    }
  }
  return resolveWyLocalOffice(row, parse);
}
