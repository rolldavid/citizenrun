// Michigan's county export names districts with ordinals and includes the term and number
// of positions in each contest title. Keep those qualifiers when selecting the office.
import { novemberElectionDay } from '@citizenrun/rules';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { stripOhMiTermQualifiers } from '../oh-mi-local-terms.ts';
import { senateClassOfYear } from './senate.ts';

const STATE = 'tiger:state:26';

type Identity = {
  officeTypeId: string;
  title: string;
  districtKey: string;
};

// The joint ticket is one contest for governor. The three university governing boards
// share an office type, so each requires its institution's own title.
const STATEWIDE = new Map<string, readonly [string, string]>([
  [
    'governor and lieutenant governor 4 year term (1) position',
    ['governor', 'Governor of Michigan'],
  ],
  [
    'secretary of state 4 year term (1) position',
    ['secretary-of-state', 'Secretary of State of Michigan'],
  ],
  [
    'attorney general 4 year term (1) position',
    ['attorney-general', 'Attorney General of Michigan'],
  ],
  [
    'member of the state board of education 8 year terms (2) positions',
    ['state-education-board', 'Member of the State Board of Education'],
  ],
  [
    'regent of the university of michigan 8 year terms (2) positions',
    ['university-regent', 'Regent of the University of Michigan'],
  ],
  [
    'trustee of michigan state university 8 year terms (2) positions',
    ['university-regent', 'Trustee of Michigan State University'],
  ],
  [
    'governor of wayne state university 8 year terms (2) positions',
    ['university-regent', 'Governor of Wayne State University'],
  ],
  // Only the statewide full term. Lower court districts, partial terms and separate
  // incumbent ballots need seat identities beyond a district number.
  [
    'justice of supreme court 8 year terms (2) positions',
    ['state-appellate-judge', 'Justice of the Supreme Court'],
  ],
]);

const DISTRICTS = new Map<string, readonly [string, string, string, number]>([
  [
    'representative in congress 2 year term (1) position',
    ['us-house', 'U.S. Representative, Congressional District', 'cd', 2],
  ],
  [
    'state senator 4 year term (1) position',
    ['state-senate', 'State Senator, District', 'sldu', 3],
  ],
  [
    'representative in state legislature 2 year term (1) position',
    ['state-house', 'State Representative, District', 'sldl', 3],
  ],
]);

/** Single-seat legislative or congressional partial term (`Partial Term Ending 1/1/2027 (1) Position`). */
const PARTIAL_DISTRICTS = new Map<string, readonly [string, string, string, number]>([
  [
    'representative in congress',
    ['us-house', 'U.S. Representative, Congressional District', 'cd', 2],
  ],
  ['state senator', ['state-senate', 'State Senator, District', 'sldu', 3]],
  [
    'representative in state legislature',
    ['state-house', 'State Representative, District', 'sldl', 3],
  ],
]);

function districtFamily(tail: string): readonly [string, string, string, number] | undefined {
  const full = DISTRICTS.get(tail);
  if (full !== undefined) return full;
  const partial = /^(.+?)(?: -)? partial term ending \d{1,2}\/\d{1,2}\/\d{4} \(1\) position$/u.exec(
    tail,
  )?.[1];
  return partial === undefined ? undefined : PARTIAL_DISTRICTS.get(partial);
}

function identity(row: AllowedFilingRow): Identity | null {
  const office = normaliseOfficeText(row.office_text);
  const district = /^(([1-9]\d{0,2})(?:st|nd|rd|th)) district (.+)$/u.exec(office);
  if (district) {
    const number = Number(district[2]);
    const family = districtFamily(district[3] ?? '');
    if (!family || ordinal(number) !== district[1]) return null;
    if (
      row.district_text !== null &&
      (!/^\d{1,3}$/u.test(row.district_text) || Number(row.district_text) !== number)
    )
      return null;
    const [officeTypeId, prefix, layer, width] = family;
    if (String(number).length > width) return null;
    return {
      officeTypeId,
      title: prefix + ' ' + String(number),
      districtKey: 'tiger:' + layer + ':26' + String(number).padStart(width, '0'),
    };
  }
  if (row.district_text !== null || row.jurisdiction_text !== null) return null;
  if (office === 'united states senator 6 year term (1) position') {
    const senateClass = senateClassOfYear(Number(row.election_date.slice(0, 4)));
    if (senateClass === null) return null;
    return {
      officeTypeId: 'us-senate',
      title: 'U.S. Senator, Class ' + String(senateClass),
      districtKey: STATE,
    };
  }
  const statewide = STATEWIDE.get(office);
  return statewide === undefined
    ? null
    : { officeTypeId: statewide[0], title: statewide[1], districtKey: STATE };
}

type MiCountyRoleSpec = {
  readonly officeTypeIds: readonly string[];
  /**
   * Canonical role predicate over the normalized candidate office title. Mandatory for shared
   * office types (`county-row-other`) so road commissioners, registers of deeds, drain
   * commissioners, and surveyors can NEVER fall back onto one another.
   */
  readonly matchesOfficeTitle?: (normalizedTitle: string) => boolean;
};

const isRoadCommissionTitle = (t: string): boolean =>
  /\broad\s+commission(?:er)?s?\b/u.test(t) &&
  !/\b(?:register\s+of\s+deeds|drain|water\s+resources|surveyor|millage|engineer|manager|superintendent|highway)\b/u.test(
    t,
  );

const isRegisterOfDeedsTitle = (t: string): boolean =>
  /\bregister\s+of\s+deeds\b/u.test(t) && !/\bcounty\s+clerk\b/u.test(t);

const isDrainCommissionerTitle = (t: string): boolean =>
  /\b(?:drain|water\s+resources)\s+commissioner\b/u.test(t) && !/\broad\b/u.test(t);

const isCountySurveyorTitle = (t: string): boolean =>
  /\bsurveyor\b/u.test(t) && !/\b(?:register\s+of\s+deeds|drain|road)\b/u.test(t);

const MI_COUNTY_ROAD_ROLE_SPEC: MiCountyRoleSpec = {
  officeTypeIds: ['county-row-other', 'county-road-commission', 'road-commission'],
  matchesOfficeTitle: isRoadCommissionTitle,
};

const MI_COUNTY_ROLES: Readonly<Record<string, MiCountyRoleSpec>> = {
  'county executive': { officeTypeIds: ['county-executive'] },
  executive: { officeTypeIds: ['county-executive'] },
  sheriff: { officeTypeIds: ['sheriff'] },
  'county sheriff': { officeTypeIds: ['sheriff'] },
  'county clerk': { officeTypeIds: ['county-clerk'] },
  'county clerk and register of deeds': { officeTypeIds: ['county-clerk'] },
  clerk: { officeTypeIds: ['county-clerk'] },
  'county treasurer': { officeTypeIds: ['county-treasurer'] },
  treasurer: { officeTypeIds: ['county-treasurer'] },
  'prosecuting attorney': { officeTypeIds: ['district-attorney'] },
  'county prosecuting attorney': { officeTypeIds: ['district-attorney'] },
  'register of deeds': {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isRegisterOfDeedsTitle,
  },
  'county register of deeds': {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isRegisterOfDeedsTitle,
  },
  'drain commissioner': {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isDrainCommissionerTitle,
  },
  'county drain commissioner': {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isDrainCommissionerTitle,
  },
  'water resources commissioner': {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isDrainCommissionerTitle,
  },
  'road commissioner': MI_COUNTY_ROAD_ROLE_SPEC,
  'county road commissioner': MI_COUNTY_ROAD_ROLE_SPEC,
  'road commission': MI_COUNTY_ROAD_ROLE_SPEC,
  'county road commission': MI_COUNTY_ROAD_ROLE_SPEC,
  'board of county road commissioners': MI_COUNTY_ROAD_ROLE_SPEC,
  'road commission member': MI_COUNTY_ROAD_ROLE_SPEC,
  'member of county road commission': MI_COUNTY_ROAD_ROLE_SPEC,
  'member of the board of county road commissioners': MI_COUNTY_ROAD_ROLE_SPEC,
  'county surveyor': {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isCountySurveyorTitle,
  },
  surveyor: {
    officeTypeIds: ['county-row-other'],
    matchesOfficeTitle: isCountySurveyorTitle,
  },
  'county commissioner': { officeTypeIds: ['county-commission'] },
  commissioner: { officeTypeIds: ['county-commission'] },
};

const MI_TOWNSHIP_ROLES: Readonly<
  Record<string, { readonly type: string; readonly suffix: string }>
> = {
  supervisor: { type: 'town-executive', suffix: 'supervisor' },
  clerk: { type: 'city-officer', suffix: 'clerk' },
  treasurer: { type: 'city-officer', suffix: 'treasurer' },
  trustee: { type: 'town-board', suffix: 'trustee' },
  trustees: { type: 'town-board', suffix: 'trustee' },
};

function miPickUniqueOffice(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((o) => !o.placeholder);
  if (real.length === 1 && real[0] !== undefined) return real[0].slug;
  const dated = real.filter((o) =>
    parse.elections.some((e) => e.officeSlug === o.slug && e.date === row.election_date),
  );
  return dated.length === 1 && dated[0] !== undefined ? dated[0].slug : null;
}

function miReportingCountyKey(parse: ParseContext, jurisdictionText: string | null): string | null {
  if (jurisdictionText === null || jurisdictionText.trim() === '') return null;
  const base = normaliseOfficeText(jurisdictionText)
    .replace(/^county\s+of\s+/u, '')
    .replace(/\s+county$/u, '')
    .trim();
  if (base === '') return null;
  const variants = new Set<string>([base, `${base} county`]);
  const counties = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && variants.has(normaliseOfficeText(unit.name)),
  );
  return counties.length === 1 ? (counties[0]?.key ?? null) : null;
}

function miUniqueUnit(
  parse: ParseContext,
  kind: ContestJurisdiction['kind'],
  rawName: string,
  suffixes: readonly string[],
  reportingCountyKey: string | null = null,
): ContestJurisdiction | null {
  let base = normaliseOfficeText(rawName).trim();
  const rawBase = base.replace(/^(?:charter\s+township|township|city|village)\s+of\s+/u, '').trim();
  base = rawBase;
  for (const suffix of suffixes) {
    base = base.replace(new RegExp(`\\s+${suffix}$`, 'u'), '').trim();
  }
  if (base === '' && rawBase === '') return null;
  const variants = new Set<string>([
    ...(rawBase === '' ? [] : [rawBase, ...suffixes.map((s) => `${rawBase} ${s}`)]),
    ...(base === '' ? [] : [base, ...suffixes.map((s) => `${base} ${s}`)]),
  ]);
  let found = parse.jurisdictions.filter(
    (unit) => unit.kind === kind && variants.has(normaliseOfficeText(unit.name)),
  );
  // Zero cross-county bleed: when a reporting county is known and matching units carry parentKey
  // county links, restrict strictly to units inside the reporting county (refusing units whose
  // parentKey belongs exclusively to a different county).
  if (reportingCountyKey !== null && found.length > 0 && kind !== 'county') {
    const insideCounty = found.filter((unit) => unit.parentKey === reportingCountyKey);
    const unscoped = found.filter((unit) => unit.parentKey === null);
    if (insideCounty.length > 0) {
      found = insideCounty;
    } else if (unscoped.length > 0 && unscoped.length === found.length) {
      found = unscoped;
    } else {
      return null;
    }
  }
  return found.length === 1 ? (found[0] ?? null) : null;
}

function miSeatMatches(office: ContestOffice, unitKey: string, kind: string, num: number): boolean {
  const token = `${kind}-${String(num)}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${token}` ||
    office.districtKey.endsWith(`:${token}`)
  ) {
    return true;
  }
  const norm = normaliseOfficeText(office.title);
  return norm.endsWith(`, ${kind} ${String(num)}`) || norm.endsWith(` ${kind} ${String(num)}`);
}

const MI_SCHOOL_SUFFIXES = [
  'public schools community district',
  'community school district',
  'public school district',
  'rural agricultural school',
  'rural agricultural schools',
  'area public schools',
  'area community schools',
  'area schools',
  'consolidated schools',
  'agricultural school',
  'community schools',
  'public schools',
  'school district',
  'school',
] as const;

function stripMiSchoolPrefix(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/^(?:school\s+district\s+of\s+the\s+city\s+of|school\s+district\s+of)\s+/u, '')
    .trim();
}

function resolveMiCityOrVillageOffice(
  parse: ParseContext,
  row: AllowedFilingRow,
  unitName: string,
  rest: string,
  reportingCountyKey: string | null,
): string | null {
  const unit = miUniqueUnit(parse, 'city', unitName, ['city', 'village'], reportingCountyKey);
  if (unit === null) return null;
  if (rest === 'mayor' || rest === 'village president' || rest === 'president') {
    return miPickUniqueOffice(
      parse.offices.filter(
        (o) => !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'mayor',
      ),
      row,
      parse,
    );
  }
  const officerMatch = /^(?:(?:city|village) )?(?<role>clerk|treasurer)$/u.exec(rest);
  if (officerMatch?.groups?.['role'] !== undefined) {
    const role = officerMatch.groups['role'];
    return miPickUniqueOffice(
      parse.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'city-officer' &&
          normaliseOfficeText(o.title).includes(role),
      ),
      row,
      parse,
    );
  }
  const councilMatch =
    /^(?:(?:city|village) )?(?:council(?: ?member| ?person)?|commission(?:er)?|trustees?)(?: (?<atlarge>at[- ]large)| (?<kind>ward|district) (?<n>\d{1,2}))?$/u.exec(
      rest,
    );
  if (councilMatch !== null) {
    const seats = parse.offices.filter(
      (o) => !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'city-council',
    );
    if (councilMatch.groups?.['atlarge']) {
      return miPickUniqueOffice(
        seats.filter((o) => normaliseOfficeText(o.title).includes('at large')),
        row,
        parse,
      );
    }
    const n = councilMatch.groups?.['n'] ? Number(councilMatch.groups['n']) : null;
    if (n !== null && Number.isInteger(n) && n >= 1) {
      const kind = councilMatch.groups?.['kind'] ?? 'ward';
      return miPickUniqueOffice(
        seats.filter((o) => miSeatMatches(o, unit.key, kind, n)),
        row,
        parse,
      );
    }
    return miPickUniqueOffice(
      seats.filter((o) => !/,\s*(?:ward|district|at large)/iu.test(o.title)),
      row,
      parse,
    );
  }
  return null;
}

function resolveMiLocalOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.jurisdictions.length === 0) return null;
  const reportingCountyKey = miReportingCountyKey(parse, row.jurisdiction_text);
  const stripped = normaliseOfficeText(
    stripOhMiTermQualifiers(row.office_text)
      .replace(/\s*\(\s*non-?partisan\s*\)\s*$/iu, '')
      .replace(/\s+\bnon-?partisan\b\s*$/iu, '')
      .replace(/\s+\b\d{1,2}\s*yr\.?\b/giu, '')
      .replace(/\s*[-–—]\s*/gu, ' '),
  );
  if (
    stripped === '' ||
    /\b(?:proposal|millage|bond|levy|judge|justice|court|engineer|highway\s+superintendent|road\s+manager|managing\s+director)\b/u.test(
      stripped,
    )
  ) {
    return null;
  }

  // Township offices: forward ("CHARTER TOWNSHIP OF CANTON TRUSTEE", "CANTON TWP. CLERK") and
  // reversed ("SUPERVISOR CANTON TOWNSHIP", "TOWNSHIP CLERK FOR BERRIEN TWP")
  const twpPrefix =
    /^(?:(?:charter )?(?:township|twp\.?) of (?<unit1>[a-z .'-]+)|(?<unit2>[a-z .'-]+) (?:charter )?(?:township|twp\.?)) (?:(?:township|twp\.?) )?(?<role>supervisor|clerk|treasurer|trustees?)$/u.exec(
      stripped,
    );
  const twpReversed =
    twpPrefix === null
      ? /^(?:(?:township|twp\.?) )?(?<role>supervisor|clerk|treasurer|trustees?)(?: for)? (?:(?:charter )?(?:township|twp\.?) of (?<unit1>[a-z .'-]+)|(?<unit2>[a-z .'-]+) (?:charter )?(?:township|twp\.?))$/u.exec(
          stripped,
        )
      : null;
  const twpMatch = twpPrefix ?? twpReversed;
  if (twpMatch !== null) {
    const unitName = twpMatch.groups?.['unit1'] || twpMatch.groups?.['unit2'] || '';
    const roleSpec = MI_TOWNSHIP_ROLES[twpMatch.groups?.['role'] ?? ''];
    const unit = miUniqueUnit(
      parse,
      'township',
      unitName,
      ['charter township', 'township'],
      reportingCountyKey,
    );
    if (unit !== null && roleSpec !== undefined) {
      return miPickUniqueOffice(
        parse.offices.filter(
          (o) =>
            !o.placeholder &&
            o.jurisdictionKey === unit.key &&
            (o.officeTypeId === roleSpec.type ||
              normaliseOfficeText(o.title).includes(roleSpec.suffix)),
        ),
        row,
        parse,
      );
    }
  }

  // School board contests (check before municipal so "School District of the City of X" never matches city rules).
  // Supports Dominion SOVC, Enhanced Voting, Clarity, and election archive titles:
  // - "Local School District Board Member for Alpena Public Schools"
  // - "Board Member School District of the City of Cadillac"
  // - "Sch Bd Member for Shelby Public Schools"
  // - "Alpena Public Schools Brd. Mem." / "Detroit Public Schools Community District Board Member"
  // - "Hart School Board Member 4 Yr"
  // - Archive split form: office_text = "School Board Member" + district_text = "Marquette Area Public Schools"
  const schoolGenericWithDistrict =
    row.district_text !== null &&
    /^(?:(?:local )?school district )?(?:school |sch\.? )?(?:board member|board of education(?: member)?|brd\.? mem\.?|trustee)$/u.test(
      stripped,
    )
      ? row.district_text
      : null;
  const schoolRoleFirst =
    schoolGenericWithDistrict === null
      ? /^(?:(?:local )?school district |school |sch\.? )?(?:board(?: of education)? member|bd\.? member|brd\.? mem\.?|board trustee)(?: for)? (?<school>[a-z0-9 .'-]+)$/u.exec(
          stripped,
        )
      : null;
  const schoolUnitFirst =
    schoolGenericWithDistrict === null && schoolRoleFirst === null
      ? /^(?<school>[a-z0-9 .'-]+?)\s+(?:(?:school|sch\.?)\s+)?(?:board\s+member|board\s+of\s+education(?:\s+(?:member|trustee))?|brd\.?\s+mem\.?|trustee)$/u.exec(
          stripped,
        )
      : null;

  const rawSchoolName =
    schoolGenericWithDistrict ??
    schoolRoleFirst?.groups?.['school'] ??
    schoolUnitFirst?.groups?.['school'];
  if (rawSchoolName !== undefined) {
    const unit = miUniqueUnit(
      parse,
      'school_district',
      stripMiSchoolPrefix(rawSchoolName),
      MI_SCHOOL_SUFFIXES,
      reportingCountyKey,
    );
    if (unit !== null) {
      return miPickUniqueOffice(
        parse.offices.filter(
          (o) =>
            !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'school-board',
        ),
        row,
        parse,
      );
    }
  }

  // City / village mayor, council, trustee, clerk, treasurer:
  // Forward: "CITY OF ANN ARBOR COUNCIL MEMBER WARD 1", "VILLAGE OF SHELBY TRUSTEE", "NEW ERA VILLAGE TRUSTEE"
  // Reversed: "VILLAGE TRUSTEE FOR VILLAGE OF SHELBY", "MAYOR CITY OF ALPENA", "COUNCIL MEMBER CITY OF CADILLAC"
  // Dash-separated (Detroit municipal summary): "Mayor - City of Detroit", "City Council - Detroit District 1"
  const muniForward =
    /^(?:(?:city|village) of (?<unit1>[a-z .'-]+)|(?<unit2>[a-z .'-]+?) (?:city|village)) (?<rest>(?:(?:city|village) )?(?:mayor|village president|president|council(?: ?member| ?person)?|commission(?:er)?|trustees?|clerk|treasurer)(?: .+)?)$/u.exec(
      stripped,
    );
  if (muniForward !== null) {
    const unitName = muniForward.groups?.['unit1'] || muniForward.groups?.['unit2'] || '';
    const rest = (muniForward.groups?.['rest'] ?? '').trim();
    const resolved = resolveMiCityOrVillageOffice(parse, row, unitName, rest, reportingCountyKey);
    if (resolved !== null) return resolved;
  }

  const muniReversed =
    /^(?<rest>(?:(?:city|village) )?(?:mayor|village president|president|council(?: ?member| ?person)?|commission(?:er)?|trustees?|clerk|treasurer)(?: (?:at[- ]large|(?:ward|district) \d{1,2}))?)(?:,)?(?: for)? (?:(?:city|village) of (?<unit1>[a-z .'-]+)|(?<unit2>[a-z .'-]+?) (?:city|village))$/u.exec(
      stripped,
    );
  if (muniReversed !== null) {
    const unitName = muniReversed.groups?.['unit1'] || muniReversed.groups?.['unit2'] || '';
    const rest = (muniReversed.groups?.['rest'] ?? '').trim();
    const resolved = resolveMiCityOrVillageOffice(parse, row, unitName, rest, reportingCountyKey);
    if (resolved !== null) return resolved;
  }

  // Dash-separated Detroit-style municipal summary: "City Council Detroit District 1" (after normaliseOfficeText removes `-`)
  const muniCityDistrict =
    /^(?<role>(?:city )?(?:council(?: ?member| ?person)?|commission(?:er)?|mayor|clerk|treasurer)) (?<unit>[a-z .'-]+?) (?<tail>at[- ]large|(?:ward|district) \d{1,2})$/u.exec(
      stripped,
    );
  if (muniCityDistrict !== null) {
    const unitName = muniCityDistrict.groups?.['unit'] ?? '';
    const rest =
      `${muniCityDistrict.groups?.['role'] ?? ''} ${muniCityDistrict.groups?.['tail'] ?? ''}`.trim();
    const resolved = resolveMiCityOrVillageOffice(parse, row, unitName, rest, reportingCountyKey);
    if (resolved !== null) return resolved;
  }

  // Election archive split form: office_text = "City Commissioner" / "City Council" / "Mayor", district_text = "City of Marquette" / "Marquette City"
  if (
    row.district_text !== null &&
    /^(?:(?:city|village) )?(?:mayor|village president|president|council(?: ?member| ?person)?|commission(?:er)?|trustees?|clerk|treasurer)(?: (?:at[- ]large|(?:ward|district) \d{1,2}))?$/u.test(
      stripped,
    )
  ) {
    const resolved = resolveMiCityOrVillageOffice(
      parse,
      row,
      row.district_text,
      stripped,
      reportingCountyKey,
    );
    if (resolved !== null) return resolved;
  }

  // County officers and county commissioners
  const countyCommMatch =
    /^(?:(?<county>[a-z .'-]+?) )?county commissioner(?: (?<ord>\d{1,2})(?:st|nd|rd|th) district| district (?<n>\d{1,2}))?$/u.exec(
      stripped,
    );
  if (countyCommMatch !== null) {
    const unit = miUniqueUnit(
      parse,
      'county',
      countyCommMatch.groups?.['county'] || (row.jurisdiction_text ?? ''),
      ['county'],
    );
    if (unit !== null) {
      const nRaw = countyCommMatch.groups?.['ord'] || countyCommMatch.groups?.['n'] || '';
      const n = nRaw !== '' ? Number(nRaw) : null;
      const seats = parse.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'county-commission',
      );
      if (n !== null && Number.isInteger(n) && n >= 1) {
        return miPickUniqueOffice(
          seats.filter((o) => miSeatMatches(o, unit.key, 'district', n)),
          row,
          parse,
        );
      }
      return miPickUniqueOffice(seats, row, parse);
    }
  }

  const countyOfficerMatch =
    /^(?:(?<county>[a-z .'-]+?) county )?(?<role>county executive|executive|county sheriff|sheriff|county clerk and register of deeds|county clerk|clerk|county treasurer|treasurer|county prosecuting attorney|prosecuting attorney|county register of deeds|register of deeds|county drain commissioner|drain commissioner|water resources commissioner|member of the board of county road commissioners|member of county road commission|board of county road commissioners|county road commissioner|road commissioner|county road commission|road commission member|road commission|county surveyor|surveyor)$/u.exec(
      stripped,
    );
  if (countyOfficerMatch !== null) {
    const namedCounty = (countyOfficerMatch.groups?.['county'] ?? '').trim();
    const roleKey = countyOfficerMatch.groups?.['role'] ?? '';
    const roleSpec = MI_COUNTY_ROLES[roleKey];
    if (roleSpec === undefined) return null;

    // Resolve reporting county first; when an explicit county prefix also appears in the office
    // text, require it to agree with the reporting county (a conflicting named county is a hold).
    const namedUnit =
      namedCounty !== '' ? miUniqueUnit(parse, 'county', namedCounty, ['county']) : null;
    if (namedCounty !== '' && namedUnit === null) return null;
    const reportingUnit =
      row.jurisdiction_text !== null && row.jurisdiction_text.trim() !== ''
        ? miUniqueUnit(parse, 'county', row.jurisdiction_text, ['county'])
        : null;
    if (namedUnit !== null && reportingUnit !== null && namedUnit.key !== reportingUnit.key) {
      return null;
    }
    const unit = namedUnit ?? reportingUnit;
    if (unit !== null) {
      const candidates = parse.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === unit.key &&
          roleSpec.officeTypeIds.includes(o.officeTypeId) &&
          (roleSpec.matchesOfficeTitle === undefined ||
            roleSpec.matchesOfficeTitle(normaliseOfficeText(o.title))),
      );
      return miPickUniqueOffice(candidates, row, parse);
    }
  }

  return null;
}

/**
 * Resolves Michigan judicial contests from 2022, 2024, and 2026 SOS election exports (handling
 * both 2024/2026 phrasing and 2022 title variations: Court of Appeals, Circuit Court, District
 * Court including 95th-A/95th-B, and Probate Court).
 */
export function resolveMiJudicialContestTitle(
  officeText: string,
  jurisdictionText: string | null = null,
): { readonly officeTypeId: string; readonly title: string } | null {
  const norm = normaliseOfficeText(officeText);
  if (norm === '' || !/\b(?:judge|justice|court|probate)\b/u.test(norm)) return null;

  if (/\b(?:justice of (?:the )?supreme court|supreme court justice)\b/u.test(norm)) {
    return { officeTypeId: 'state-appellate-judge', title: 'Justice of the Supreme Court' };
  }

  const coa =
    /\b(?:judge of (?:the )?)?court of appeals\b.*\b(?:(?<ord>[1-4])(?:st|nd|rd|th) district|district (?<num>[1-4]))\b|\b(?<ord2>[1-4])(?:st|nd|rd|th) district court of appeals\b/u.exec(
      norm,
    );
  if (coa !== null) {
    const d = coa.groups?.['ord'] ?? coa.groups?.['num'] ?? coa.groups?.['ord2'];
    if (d !== undefined) {
      return {
        officeTypeId: 'state-appellate-judge',
        title: `Judge of the Court of Appeals, District ${d}`,
      };
    }
  }

  const circuit =
    /\b(?:judge of (?:the )?)?(?:(?<ord>[1-9]\d?)(?:st|nd|rd|th)(?: judicial)? circuit(?: court)?|circuit court (?<ord2>[1-9]\d?)(?:st|nd|rd|th)(?: judicial)? circuit|circuit judge (?<ord3>[1-9]\d?)(?:st|nd|rd|th)(?: judicial)? circuit)\b/u.exec(
      norm,
    );
  if (circuit !== null) {
    const n = Number(
      circuit.groups?.['ord'] ?? circuit.groups?.['ord2'] ?? circuit.groups?.['ord3'],
    );
    if (Number.isInteger(n) && n >= 1 && n <= 57) {
      return {
        officeTypeId: 'trial-judge',
        title: `Circuit Judge, ${ordinal(n)} Judicial Circuit`,
      };
    }
  }

  const district =
    /\b(?:judge of (?:the )?)?(?:(?<ord>[1-9]\d?)(?:st|nd|rd|th)(?<sub1>[- ]?[ab])?(?: judicial)? district(?: court)?|district court (?<ord2>[1-9]\d?)(?:st|nd|rd|th)(?<sub2>[- ]?[ab])?(?: judicial)? district|district judge (?<ord3>[1-9]\d?)(?:st|nd|rd|th)(?<sub3>[- ]?[ab])?(?: judicial)? district)\b/u.exec(
      norm,
    );
  if (district !== null && !/\bcourt of appeals\b/u.test(norm)) {
    const n = Number(
      district.groups?.['ord'] ?? district.groups?.['ord2'] ?? district.groups?.['ord3'],
    );
    const rawSub = (
      district.groups?.['sub1'] ??
      district.groups?.['sub2'] ??
      district.groups?.['sub3'] ??
      ''
    )
      .replace(/[-\s]+/gu, '')
      .toUpperCase();
    if (Number.isInteger(n) && n >= 1 && n <= 98) {
      const suffix = rawSub !== '' ? `-${rawSub}` : '';
      return {
        officeTypeId: 'trial-judge',
        title: `District Judge, ${ordinal(n)}${suffix} District`,
      };
    }
  }

  if (/\bprobate\b/u.test(norm)) {
    const probateCounty =
      /\bprobate(?: court)?(?: judge)?(?: of| for)? (?<county>[a-z .'-]+?) county\b|\b(?<county2>[a-z .'-]+?) county probate(?: court)? judge\b/u.exec(
        norm,
      );
    const rawCounty =
      probateCounty?.groups?.['county'] ??
      probateCounty?.groups?.['county2'] ??
      (jurisdictionText !== null
        ? normaliseOfficeText(jurisdictionText).replace(/\s+county$/u, '')
        : '');
    if (rawCounty !== '') {
      const formatted = rawCounty
        .replace(/\b(?:st)\b/gu, 'St.')
        .split(/\s+/u)
        .map((w) => (w === 'St.' ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
      return {
        officeTypeId: 'trial-judge',
        title: `Judge of Probate, ${formatted} County`,
      };
    }
  }

  return null;
}

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'MI') return null;
  const year = Number(row.election_date.slice(0, 4));
  const isEvenGeneral =
    /^20\d{2}-11-\d{2}$/u.test(row.election_date) &&
    year % 2 === 0 &&
    row.election_date === novemberElectionDay(year);
  if (isEvenGeneral) {
    const target = identity(row);
    if (target !== null) {
      const matches = parse.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === 'state:MI' &&
          o.officeTypeId === target.officeTypeId &&
          o.districtKey === target.districtKey,
      );
      const title = normaliseOfficeText(target.title);
      const found = matches.filter((o) => normaliseOfficeText(o.title) === title);
      const [only] = found;
      if (found.length !== 1 || !only) return null;
      // A simultaneous special election or a conflicting calendar cannot establish the class.
      if (
        target.officeTypeId === 'us-senate' &&
        parse.elections.some(
          (e) =>
            e.date === row.election_date &&
            matches.some((o) => o.slug === e.officeSlug) &&
            (e.officeSlug !== only.slug || e.kind !== 'general'),
        )
      )
        return null;
      return only.slug;
    }
  }
  return resolveMiLocalOffice(row, parse);
}
