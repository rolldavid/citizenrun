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

const MI_COUNTY_ROLES: Readonly<Record<string, string>> = {
  'county executive': 'county-executive',
  executive: 'county-executive',
  sheriff: 'sheriff',
  'county sheriff': 'sheriff',
  'county clerk': 'county-clerk',
  'county clerk and register of deeds': 'county-clerk',
  clerk: 'county-clerk',
  'county treasurer': 'county-treasurer',
  treasurer: 'county-treasurer',
  'prosecuting attorney': 'district-attorney',
  'county prosecuting attorney': 'district-attorney',
  'register of deeds': 'county-row-other',
  'drain commissioner': 'county-row-other',
  'water resources commissioner': 'county-row-other',
  'road commissioner': 'county-row-other',
  'county surveyor': 'county-row-other',
  'county commissioner': 'county-commission',
  commissioner: 'county-commission',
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

function miUniqueUnit(
  parse: ParseContext,
  kind: ContestJurisdiction['kind'],
  rawName: string,
  suffixes: readonly string[],
): ContestJurisdiction | null {
  let base = normaliseOfficeText(rawName).trim();
  base = base.replace(/^(?:charter\s+township|township|city|village)\s+of\s+/u, '').trim();
  for (const suffix of suffixes) {
    base = base.replace(new RegExp(`\\s+${suffix}$`, 'u'), '').trim();
  }
  if (base === '') return null;
  const variants = new Set<string>([base, ...suffixes.map((s) => `${base} ${s}`)]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === kind && variants.has(normaliseOfficeText(unit.name)),
  );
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

function resolveMiLocalOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.jurisdictions.length === 0) return null;
  const stripped = normaliseOfficeText(stripOhMiTermQualifiers(row.office_text));
  if (stripped === '' || /\b(?:proposal|millage|bond|levy|judge|justice|court)\b/u.test(stripped)) {
    return null;
  }

  // Township offices: e.g. "CHARTER TOWNSHIP OF CANTON TRUSTEE" or "CANTON TOWNSHIP SUPERVISOR"
  const twpPrefix =
    /^(?:(?:charter )?township of (?<unit1>[a-z .'-]+)|(?<unit2>[a-z .'-]+) (?:charter )?township) (?:township )?(?<role>supervisor|clerk|treasurer|trustees?)$/u.exec(
      stripped,
    );
  if (twpPrefix !== null) {
    const unitName = twpPrefix.groups?.['unit1'] || twpPrefix.groups?.['unit2'] || '';
    const roleSpec = MI_TOWNSHIP_ROLES[twpPrefix.groups?.['role'] ?? ''];
    const unit = miUniqueUnit(parse, 'township', unitName, ['charter township', 'township']);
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

  // City / village mayor and council: e.g. "CITY OF ANN ARBOR COUNCIL MEMBER WARD 1"
  const muniMatch =
    /^(?:(?:city|village) of (?<unit1>[a-z .'-]+?)|(?<unit2>[a-z .'-]+?) (?:city|village)) (?<rest>(?:(?:city|village) )?(?:mayor|village president|president|council(?: ?member| ?person)?|commissioner|trustee)(?: .+)?)$/u.exec(
      stripped,
    );
  if (muniMatch !== null) {
    const unitName = muniMatch.groups?.['unit1'] || muniMatch.groups?.['unit2'] || '';
    const rest = (muniMatch.groups?.['rest'] ?? '').trim();
    const unit = miUniqueUnit(parse, 'city', unitName, ['city', 'village']);
    if (unit !== null) {
      if (rest === 'mayor' || rest === 'village president' || rest === 'president') {
        return miPickUniqueOffice(
          parse.offices.filter(
            (o) => !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'mayor',
          ),
          row,
          parse,
        );
      }
      const councilMatch =
        /^(?:(?:city|village) )?(?:council(?: ?member| ?person)?|commissioner|trustee)(?: (?<atlarge>at[- ]large)| (?<kind>ward|district) (?<n>\d{1,2}))?$/u.exec(
          rest,
        );
      if (councilMatch !== null) {
        const seats = parse.offices.filter(
          (o) =>
            !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'city-council',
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
    }
  }

  // School board: e.g. "DETROIT PUBLIC SCHOOLS COMMUNITY DISTRICT BOARD MEMBER"
  const schoolMatch =
    /^(?<school>[a-z0-9 .'-]+?)\s+(?:school\s+)?(?:board\s+member|board\s+of\s+education(?:\s+member)?|trustee)$/u.exec(
      stripped,
    );
  if (schoolMatch !== null) {
    const unit = miUniqueUnit(parse, 'school_district', schoolMatch.groups?.['school'] ?? '', [
      'public schools community district',
      'community schools',
      'public schools',
      'school district',
    ]);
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
    /^(?:(?<county>[a-z .'-]+?) county )?(?<role>county executive|executive|county sheriff|sheriff|county clerk and register of deeds|county clerk|clerk|county treasurer|treasurer|county prosecuting attorney|prosecuting attorney|register of deeds|drain commissioner|water resources commissioner|road commissioner|county surveyor)$/u.exec(
      stripped,
    );
  if (countyOfficerMatch !== null) {
    const unit = miUniqueUnit(
      parse,
      'county',
      countyOfficerMatch.groups?.['county'] || (row.jurisdiction_text ?? ''),
      ['county'],
    );
    const officeTypeId = MI_COUNTY_ROLES[countyOfficerMatch.groups?.['role'] ?? ''];
    if (unit !== null && officeTypeId !== undefined) {
      return miPickUniqueOffice(
        parse.offices.filter(
          (o) =>
            !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === officeTypeId,
        ),
        row,
        parse,
      );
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
