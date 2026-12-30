// Indiana results contest map: federal, statewide constitutional offices (including State
// Comptroller / former Auditor of State), General Assembly, Supreme Court, Court of Appeals, Tax
// Court, county Circuit/Superior Courts (including numbered divisions), City/Town Courts, county
// officers (including Marion County & Dearborn-Ohio Prosecuting Attorney), municipal offices
// (including Indianapolis), and township offices matched against data/templates/in/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:IN';
const STATE_FIPS = '18';

export type InResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const ORDINAL_TO_WORD: Readonly<Record<string, string>> = {
  '1': 'first',
  first: 'first',
  '2': 'second',
  second: 'second',
  '3': 'third',
  third: 'third',
  '4': 'fourth',
  fourth: 'fourth',
  '5': 'fifth',
  fifth: 'fifth',
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|public question|constitutional amendment|referendum|ballot (?:measure|question)|precinct committeem[ae]n|state convention delegate|convention delegate)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:unexpired term|special(?: election)?|to fill (?:a )?vacancy|retention)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .trim();
}

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) return only.slug;
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = m.groups?.[name] ?? '';
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |senate |house |council )?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function statewideByTitle(officeTypeId: string, title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

function tigerSeat(
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  width: 2 | 3,
  maxDistrict: number,
) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = readNumber(m, row);
    if (n === null || n < 1 || n > maxDistrict) return null;
    const key = `tiger:${layer}:${STATE_FIPS}${String(n).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function inCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const wanted = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function inCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:the )?(?:city|town) of /u, '')
    .replace(/ (?:city|town)(?: \(balance\))?$/u, '')
    .trim();
  if (norm === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      normaliseOfficeText(unit.name).replace(/ (?:city|town)(?: \(balance\))?$/u, '') === norm,
  );
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1 && named !== '' && row.jurisdiction_text !== null) {
    const county = inCounty('', row, parse);
    if (county !== null) {
      const inParent = found.filter((unit) => unit.parentKey === county.key);
      if (inParent.length === 1) return inParent[0] ?? null;
    }
  }
  // County-scoped unique municipal prefix fallback for abbreviated ENR town names
  // (e.g. "Fairview" in Vermillion County -> "Fairview Park", "State Line" in Warren County ->
  // "State Line City"). Requires an exact county parent match and strictly one matching place.
  if (found.length === 0 && named !== '' && row.jurisdiction_text !== null) {
    const county = inCounty('', row, parse);
    if (county !== null) {
      const prefixMatches = parse.jurisdictions.filter((unit) => {
        if (unit.kind !== 'city' || unit.parentKey !== county.key) return false;
        const unitNorm = normaliseOfficeText(unit.name)
          .replace(/ (?:city|town)(?: \(balance\))?$/u, '')
          .trim();
        return unitNorm.startsWith(`${norm} `);
      });
      if (prefixMatches.length === 1) return prefixMatches[0] ?? null;
    }
  }
  return null;
}

function inTownship(
  named: string,
  countyNamed: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/ (?:township|twp\.?)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} township`]);
  const matches = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normaliseOfficeText(unit.name)),
  );
  if (matches.length === 0) return null;
  const county =
    countyNamed !== '' || (named !== '' && row.jurisdiction_text !== null)
      ? inCounty(countyNamed, row, parse)
      : null;
  if (county !== null) {
    const inParent = matches.filter((unit) => unit.parentKey === county.key);
    if (inParent.length === 1) return inParent[0] ?? null;
    if (matches.some((unit) => unit.parentKey !== null)) return null;
  }
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

const SCHOOL_SUFFIX =
  /\s+(?:consolidated school corporation|community school corporation|community school corp|school corporation|school corp|community schools|comm schools|metropolitan school district|consolidated schools|public schools|school district|schools|csc|msd|corp)$/u;
const SCHOOL_PREFIX = /^(?:(?:the )?(?:metropolitan school district|msd) of )\s*/u;
const SCHOOL_AREA_TAIL =
  /\s+(?:[a-z]+ township|(?:district|dist|seat|area|zone)\s+\d{1,2}|at[- ]large|[a-z])$/u;

function schoolBase(name: string): string {
  const norm = normaliseOfficeText(name).trim();
  const stripped = norm
    .replace(SCHOOL_PREFIX, '')
    .replace(SCHOOL_AREA_TAIL, '')
    .replace(SCHOOL_SUFFIX, '')
    .trim();
  return stripped !== '' ? stripped : norm;
}

function inSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const exactNorm = normaliseOfficeText(raw).trim();
  if (exactNorm === '') return null;
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && normaliseOfficeText(unit.name) === exactNorm,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const base = schoolBase(raw);
  if (base === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && schoolBase(unit.name) === base,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function seatMatches(office: ContestOffice, unitKey: string, label: string, num: number): boolean {
  const slugLabel = `${label}-${String(num)}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${label} ${String(num)}`) ||
    normTitle.endsWith(` ${label} ${String(num)}`)
  );
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  'board of county commissioners': { type: 'county-executive', suffix: 'board of commissioners' },
  'county board of commissioners': { type: 'county-executive', suffix: 'board of commissioners' },
  'board of commissioners': { type: 'county-executive', suffix: 'board of commissioners' },
  commissioners: { type: 'county-executive', suffix: 'board of commissioners' },
  commissioner: { type: 'county-executive', suffix: 'board of commissioners' },
  auditor: { type: 'county-clerk', suffix: 'auditor' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  'clerk of the circuit court': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'circuit court clerk': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  'prosecuting attorney': { type: 'district-attorney', suffix: 'prosecuting attorney' },
};

export const IN_RESULTS_CONTEST_RULES: readonly InResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('(?:us|united states) senat(?:or|e)'),
    resolve: (_m, row, parse) => {
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      );
      return placed ?? senateSeatOfYear(row, parse);
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 9)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:indiana )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of indiana)?'),
    resolve: statewideByTitle('governor', 'governor of indiana'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:indiana )?(?:lieutenant|lt\\.?) governor(?: of indiana)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of indiana'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:indiana )?attorney general(?: of indiana)?'),
    resolve: statewideByTitle('attorney-general', 'indiana attorney general'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:indiana )?secretary of state(?: of indiana)?'),
    resolve: statewideByTitle('secretary-of-state', 'indiana secretary of state'),
  },
  {
    id: 'state-comptroller',
    test: rx(
      '(?:indiana )?(?:state comptroller|comptroller|auditor of state|state auditor)(?: of indiana)?',
    ),
    resolve: statewideByTitle('statewide-executive-other', 'indiana state comptroller'),
  },
  {
    id: 'treasurer-of-state',
    test: rx('(?:indiana )?(?:treasurer of state|state treasurer)(?: of indiana)?'),
    resolve: statewideByTitle('state-treasurer', 'indiana treasurer of state'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:indiana )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 50)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:indiana )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 100)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx('(?:justice(?: of the)? )?indiana supreme court(?: justice)?|supreme court justice'),
    resolve: statewideByTitle('state-appellate-judge', 'justice, indiana supreme court'),
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:judge(?: of the)? )?(?:indiana )?court of appeals(?: of indiana)? (?:(?<word>first|second|third|fourth|fifth)|(?<ord>[1-5])(?:st|nd|rd|th)|district (?<n>[1-5]))(?: district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || '';
      const ordWord = ORDINAL_TO_WORD[raw];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `judge, court of appeals of indiana, ${ordWord} district`,
      )(m, row, parse);
    },
  },
  {
    id: 'tax-court',
    test: rx('(?:judge(?: of the)? )?(?:indiana )?tax court(?: judge)?'),
    resolve: statewideByTitle('state-appellate-judge', 'judge, indiana tax court'),
  },
  {
    id: 'marion-small-claims-court',
    test: rx(
      String.raw`(?:judge(?: of(?: the)?)? )?(?:(?:marion(?: county)? )?small claims(?: court)?(?: judge)? (?<twp1>[a-z .'-]+?) (?:township|twp\.?)|(?<twp2>[a-z .'-]+?) (?:township|twp\.?) (?:marion(?: county)? )?small claims(?: court)?(?: judge)?)`,
    ),
    resolve: (m, row, parse) => {
      const twp = (m.groups?.['twp1'] || m.groups?.['twp2'] || '').trim();
      if (twp === '') return null;
      const wanted = `judge, marion county small claims court, ${twp} township`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-town-court',
    test: rx(
      String.raw`(?:judge(?: of(?: the)?)? )?(?<place>[a-z .'-]+?) (?<kind>city|town) (?:court(?: judge)?|judge)|(?<kind2>city|town)(?: court)? judge (?:of(?: the)? (?:(?:city|town) of )?)?(?<place2>[a-z .'-]+)|(?<kind3>city|town) of (?<place3>[a-z .'-]+?) (?:(?:city|town) )?(?:court )?judge`,
    ),
    resolve: (m, row, parse) => {
      const rawPlace = (m.groups?.['place'] || m.groups?.['place2'] || m.groups?.['place3'] || '')
        .replace(/^(?:the )?(?:city|town) of /u, '')
        .replace(/ (?:city|town)$/u, '')
        .trim();
      const kind = m.groups?.['kind'] || m.groups?.['kind2'] || m.groups?.['kind3'] || '';
      if (rawPlace === '' || kind === '') return null;
      const wanted = `judge, ${rawPlace} ${kind} court`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'trial-court',
    test: rx(
      String.raw`(?:judge(?: of the)? )?(?:(?<court>circuit|superior|probate) court(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?(?: (?:no\.? |number |division |div\.? )?(?<num>\d{1,2}))?(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?|\d{1,2}(?:st|nd|rd|th) judicial circuit(?: (?<jcourt>circuit) court)?(?: judge)?|(?<county>[a-z .'/-]+?) (?:county )?(?<court2>circuit|superior|probate) court(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?(?: (?:no\.? |number |division |div\.? )?(?<num2>\d{1,2}))?(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?)`,
    ),
    resolve: (m, row, parse) => {
      const rawCounty = (m.groups?.['county'] ?? '')
        .replace(/\b\d{1,2}(?:st|nd|rd|th) judicial circuit\b/gu, '')
        .replace(/\s*[/&]\s*/gu, ' and ')
        .replace(/\s+/gu, ' ')
        .trim();
      const base = countyBase(rawCounty !== '' ? rawCounty : (row.jurisdiction_text ?? ''));
      const court =
        m.groups?.['court'] || m.groups?.['court2'] || m.groups?.['jcourt'] || 'circuit';
      if (base === '' || court === '') return null;
      const num = m.groups?.['num'] || m.groups?.['num2'] || '';
      const wanted =
        num !== ''
          ? `judge, ${base} ${court} court no. ${String(Number(num))}`
          : `judge, ${base} ${court} court`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'dearborn-ohio-prosecutor',
    test: rx(
      String.raw`prosecuting attorney (?:of )?dearborn (?:and|&|\/) ohio counties(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?|dearborn (?:and|&|\/) ohio(?: counties)? prosecuting attorney(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?`,
    ),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) ===
              'prosecuting attorney, dearborn and ohio counties',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'indianapolis-council',
    test: rx(
      String.raw`(?:indianapolis )?city-county council(?: members?)?(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n < 1 || n > 25) return null;
      const indy = inCity('indianapolis', row, parse);
      if (indy === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === indy.key &&
            office.officeTypeId === 'city-council' &&
            seatMatches(office, indy.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-town-council',
    test: rx(
      String.raw`(?:(?<place1>[a-z .'-]+?) (?:(?:city|town|common) council|town board)(?: members?)?(?: (?<atlarge>at[- ]large)| (?:(?:council )?(?:district|dist|ward|seat) (?<n>\d{1,2})|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?|(?:(?:city|town|common) council|town board)(?: members?)?(?: (?<atlarge2>at[- ]large)| (?:(?:council )?(?:district|dist|ward|seat) (?<n2>\d{1,2})|(?<ord2>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))? (?:of(?: the)? )?(?:(?:city|town) of )?(?<place2>[a-z .'-]+?)(?: (?<atlarge3>at[- ]large)| (?:(?:council )?(?:district|dist|ward|seat) (?<n3>\d{1,2})|(?<ord3>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?|council(?: members?)?(?: (?<atlarge4>at[- ]large)| (?:(?:council )?(?:district|dist|ward|seat) (?<n4>\d{1,2})|(?<ord4>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))? (?:of(?: the)? )?(?:city|town) of (?<place3>[a-z .'-]+?)(?: (?<atlarge5>at[- ]large)| (?:(?:council )?(?:district|dist|ward|seat) (?<n5>\d{1,2})|(?<ord5>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?)`,
    ),
    resolve: (m, row, parse) => {
      const rawPlace = m.groups?.['place1'] || m.groups?.['place2'] || m.groups?.['place3'] || '';
      if (/\bcounty\b/iu.test(rawPlace)) return null;
      // Quarantine township-board category collisions (e.g. Borden town council title paired with
      // Wood Township / Township Board jurisdiction).
      if (row.jurisdiction_text !== null && /\btownship\b/iu.test(row.jurisdiction_text)) {
        return null;
      }
      const city = inCity(rawPlace, row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      const isAtLarge = Boolean(
        m.groups?.['atlarge'] ||
        m.groups?.['atlarge2'] ||
        m.groups?.['atlarge3'] ||
        m.groups?.['atlarge4'] ||
        m.groups?.['atlarge5'] ||
        /at[- ]large/iu.test(row.district_text ?? ''),
      );
      if (isAtLarge) {
        const atLarge = pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
        if (atLarge !== null) return atLarge;
      }
      const numStr =
        m.groups?.['ord'] ||
        m.groups?.['n'] ||
        m.groups?.['ord2'] ||
        m.groups?.['n2'] ||
        m.groups?.['ord3'] ||
        m.groups?.['n3'] ||
        m.groups?.['ord4'] ||
        m.groups?.['n4'] ||
        m.groups?.['ord5'] ||
        m.groups?.['n5'] ||
        '';
      const merged = Object.assign([], m, {
        groups: { n: numStr },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const byDistrict = pickOne(
          seats.filter(
            (office) =>
              seatMatches(office, city.key, 'district', n) ||
              seatMatches(office, city.key, 'ward', n),
          ),
          row,
          parse,
        );
        if (byDistrict !== null) return byDistrict;
      }
      const undivided = pickOne(
        seats.filter(
          (office) =>
            !office.districtKey.includes(':district-') &&
            !office.districtKey.includes(':ward-') &&
            !/\b(?:district|ward) \d+\b/iu.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
      if (undivided !== null) return undivided;
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-council',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?county council(?: members?)?(?: (?<atlarge>at[- ]large)| (?:district|dist) (?<n>\d{1,2}))?(?: (?:of )?(?<county2>[a-z .'-]+?) county)?|council(?: members?)?(?: (?<atlarge2>at[- ]large)| (?:district|dist) (?<n2>\d{1,2}))? (?:of )?(?<county3>[a-z .'-]+?) county`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] || m.groups?.['county2'] || m.groups?.['county3'] || '';
      if (/\b(?:city|town|common)\b/iu.test(named)) return null;
      const county = inCounty(named, row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (
        m.groups?.['atlarge'] ||
        m.groups?.['atlarge2'] ||
        /at[- ]large/iu.test(row.district_text ?? '')
      ) {
        return pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
      }
      const n = readNumber(m, row, m.groups?.['n2'] ? 'n2' : 'n');
      if (n !== null) {
        return pickOne(
          seats.filter((office) => seatMatches(office, county.key, 'district', n)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:county )?(?<role0>board of county commissioners|county board of commissioners|board of commissioners|commissioners?|clerk of the circuit court|circuit court clerk|prosecuting attorney|auditor|recorder|treasurer|sheriff|coroner|surveyor|assessor)(?: (?:district|dist) (?<n0>\d{1,2}))?(?: (?:of )?(?<county2>[a-z .'-]+?) county)?|(?<county>[a-z .'-]+?) (?:county )?(?<role>board of county commissioners|county board of commissioners|board of commissioners|commissioners?|clerk of the circuit court|circuit court clerk|prosecuting attorney|auditor|recorder|treasurer|sheriff|coroner|surveyor|assessor)(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] || m.groups?.['county2'] || '';
      const role = COUNTY_ROLES[m.groups?.['role0'] || m.groups?.['role'] || ''];
      if (role === undefined) return null;
      const base = countyBase(named !== '' ? named : (row.jurisdiction_text ?? ''));
      if (base === 'marion') {
        const wantedMarion = `marion county ${role.suffix}`;
        const marion = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === role.type &&
              normaliseOfficeText(office.title) === wantedMarion,
          ),
          row,
          parse,
        );
        if (marion !== null) return marion;
      }
      const county = inCounty(named, row, parse);
      if (county === null) return null;
      const n = readNumber(m, row, m.groups?.['n0'] ? 'n0' : 'n');
      const candidates = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === role.type,
      );
      if (n !== null && role.type === 'county-executive') {
        const byDistrict = pickOne(
          candidates.filter((office) => seatMatches(office, county.key, 'district', n)),
          row,
          parse,
        );
        if (byDistrict !== null) return byDistrict;
      }
      const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
        candidates.filter((office) => normaliseOfficeText(office.title) === wanted),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-office',
    test: rx(
      String.raw`(?:(?<countyLead>[a-z .'-]+?) county )?(?:(?<twp>[a-z .'-]+?) (?:township|twp\.?) (?<role>trustee|advisory board|board|assessor|constable)(?: members?)?|(?:township|twp\.?) (?<role2>trustee|advisory board|board|assessor|constable)(?: members?)?(?: (?:of )?(?<twp2>[a-z .'-]+?) (?:township|twp\.?))?|(?<role3>constable) of(?: the)?(?: marion(?: county)?)? small claims(?: court)? (?<twp3>[a-z .'-]+?) (?:township|twp\.?)|(?<twpBare>[a-z .'-]+?) (?<roleBare>advisory board|trustee))(?: (?<county>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const bareTwp = m.groups?.['twpBare'] ?? '';
      if (
        bareTwp !== '' &&
        /\b(?:township|twp|school|library|town|city|county|fire|park|hospital|cemetery|board|council|district|sanitary|conservancy|utility)\b/iu.test(
          bareTwp,
        )
      ) {
        return null;
      }
      const twp = inTownship(
        m.groups?.['twp'] || bareTwp || m.groups?.['twp2'] || m.groups?.['twp3'] || '',
        m.groups?.['county'] || m.groups?.['countyLead'] || '',
        row,
        parse,
      );
      const rawRole =
        m.groups?.['role'] ||
        m.groups?.['roleBare'] ||
        m.groups?.['role2'] ||
        m.groups?.['role3'] ||
        '';
      const role = rawRole === 'advisory board' ? 'board' : rawRole;
      if (twp === null || role === '') return null;
      const type = role === 'board' ? 'township-board' : 'township-officer';
      const wanted = `${normaliseOfficeText(twp.name)} ${role}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === twp.key &&
            office.officeTypeId === type &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school1>[a-z0-9 .'-]+?) (?:school board(?: members?| trustees?)?|board of school trustees|board of education(?: members?)?)|(?:school board(?: members?| trustees?)?|board of school trustees) (?<school2>[a-z0-9 .'-]+?))(?: (?<atlarge>at[- ]large)| (?:district|dist|seat|area|zone) (?<n>\d{1,2})| [a-z]+ township| [a-z])?`,
    ),
    resolve: (m, row, parse) => {
      const district = inSchoolDistrict(
        m.groups?.['school1'] || m.groups?.['school2'] || '',
        row,
        parse,
      );
      if (district === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === district.key &&
          office.officeTypeId === 'school-board',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        const atLarge = pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
        if (atLarge !== null) return atLarge;
      }
      const n = readNumber(m, row);
      if (n !== null) {
        const byDistrict = pickOne(
          seats.filter((office) => seatMatches(office, district.key, 'district', n)),
          row,
          parse,
        );
        if (byDistrict !== null) return byDistrict;
      }
      const undivided = pickOne(
        seats.filter(
          (office) =>
            !office.districtKey.includes(':district-') &&
            !/\bdistrict \d+\b/iu.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
      if (undivided !== null) return undivided;
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:city |town )?mayor(?: (?:of(?: the)?(?: (?:city|town))?(?: of)? )?(?<city2>[a-z .'-]+))?|(?<city1>[a-z .'-]+?) (?:city |town )?mayor`,
    ),
    resolve: (m, row, parse) => {
      const city = inCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-clerk-treasurer',
    test: rx(
      String.raw`(?:city |town )?(?:clerk[- ]treasurer|clerk)(?: (?:of(?: the)?(?: (?:city|town))?(?: of)? )?(?<city2>[a-z .'-]+))?|(?<city1>[a-z .'-]+?) (?:city |town )?(?:clerk[- ]treasurer|clerk)`,
    ),
    resolve: (m, row, parse) => {
      const city = inCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'IN') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of IN_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
