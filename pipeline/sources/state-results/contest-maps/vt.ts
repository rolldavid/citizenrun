// Vermont results contest map: places federal, statewide executive, post-2021 legislative,
// county (sheriff, state's attorney, high bailiff, assistant judge, probate judge), justice of
// the peace, and non-placeholder municipal and school board contests from Vermont Secretary of
// State election archive exports onto non-placeholder offices in the parse context.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:VT';

/** One family of Vermont results contest names: its matcher over normalised text and resolver. */
export type VtResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Optional trailing term or election modifier appended by the Vermont election archive. */
const OFFICE_MODIFIER =
  /(?:\s*\((?:unexpired|partial|special|full|\d+[- ]year)(?:\s+(?:unexpired\s+)?term|\s+election)?\)|\s+(?:unexpired|partial|full)\s+(?:\d+[- ]year\s+)?term|\s+\d+[- ]year\s+(?:unexpired\s+)?term|\s+to fill (?:a )?vacancy)$/u;

function rx(source: string): RegExp {
  return new RegExp(`^${source}$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** Normalised Vermont contest name with trailing vacancy/term modifiers removed. */
export function vtContestText(officeText: string): string {
  return normaliseOfficeText(officeText).replace(OFFICE_MODIFIER, '').trim();
}

/** The one qualifying non-placeholder office's slug: alone, or the only one with an election on the row's date. */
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

/** Canonical county name key (`Addison`, `Addison County`, `Chittenden Probate District` -> `addison`, `chittenden`). */
function countyKey(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\s+(?:probate\s+district|county\s+district|county|district)$/u, '')
    .trim();
}

/** The one Vermont county matching `row.district_text` or `row.jurisdiction_text`; null for none or several. */
function vtCounty(row: AllowedFilingRow, parse: ParseContext): ContestJurisdiction | null {
  const raw = row.district_text ?? row.jurisdiction_text ?? '';
  const wanted = countyKey(raw);
  if (wanted === '') return null;
  const matches = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyKey(unit.name) === wanted,
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** Fold town/city names with St./Saint normalisation while preserving explicit city/town kind when written. */
function foldPlaceBase(raw: string): {
  readonly base: string;
  readonly kind: 'city' | 'township' | null;
} {
  let text = normaliseOfficeText(raw)
    .replace(/^(?:city|town) of /u, '')
    .replace(/^st\.?\s+/u, 'saint ');
  let kind: 'city' | 'township' | null = null;
  if (/\s+city$/u.test(text)) {
    kind = 'city';
    text = text.replace(/\s+city$/u, '').trim();
  } else if (/\s+town$/u.test(text)) {
    kind = 'township';
    text = text.replace(/\s+town$/u, '').trim();
  }
  return { base: text, kind };
}

/**
 * The one Vermont city or town matching `raw` (`Middlebury`, `Burlington`, `Barre City`, `Barre Town`,
 * `St. Albans City`, `St. Albans Town`). Paired city/town names without an explicit kind remain ambiguous.
 */
function vtMunicipality(
  raw: string,
  parse: ParseContext,
  allowedKinds: readonly ('city' | 'township')[] = ['city', 'township'],
): ContestJurisdiction | null {
  const { base, kind } = foldPlaceBase(raw);
  if (base === '') return null;
  const matches = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'city' && unit.kind !== 'township') return false;
    if (!allowedKinds.includes(unit.kind)) return false;
    if (kind !== null && unit.kind !== kind) return false;
    return foldPlaceBase(unit.name).base === base;
  });
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** Fold a Vermont legislative district label for comparison (`Chittenden South East` == `Chittenden-Southeast`). */
function foldLegislativeDistrict(name: string): string {
  return normaliseOfficeText(name)
    .replace(/\s+(?:senatorial|state senate|state house|representative) district$/u, '')
    .replace(/-/gu, ' ')
    .replace(/\b(north|south)\s+(east|west)\b/gu, '$1$2')
    .replace(/\s+/gu, ' ')
    .trim();
}

function resolveLegislative(
  chamber: 'state-senate' | 'state-house',
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  // Post-2021 legislative maps apply from 2022 onward.
  if (row.election_date < '2022-01-01' || row.district_text === null) return null;
  const prefix = chamber === 'state-senate' ? 'tiger:sldu:50' : 'tiger:sldl:50';
  const wanted = foldLegislativeDistrict(row.district_text);
  if (wanted === '') return null;
  const districts = parse.districts.filter(
    (d) =>
      d.jurisdictionKey === STATE_KEY &&
      d.key.startsWith(prefix) &&
      foldLegislativeDistrict(d.name) === wanted,
  );
  const [district] = districts;
  if (districts.length !== 1 || district === undefined) return null;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === STATE_KEY &&
        office.officeTypeId === chamber &&
        office.districtKey === district.key,
    ),
    row,
    parse,
  );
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

const COUNTY_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly suffix: string }>
> = {
  sheriff: { officeTypeId: 'sheriff', suffix: 'sheriff' },
  "state's attorney": { officeTypeId: 'district-attorney', suffix: "state's attorney" },
  'states attorney': { officeTypeId: 'district-attorney', suffix: "state's attorney" },
  'high bailiff': { officeTypeId: 'county-row-other', suffix: 'high bailiff' },
  'assistant judge': { officeTypeId: 'trial-judge', suffix: 'assistant judge' },
  'assistant judges': { officeTypeId: 'trial-judge', suffix: 'assistant judge' },
  'probate judge': { officeTypeId: 'trial-judge', suffix: 'probate judge' },
  'judge of probate': { officeTypeId: 'trial-judge', suffix: 'probate judge' },
};

const TOWN_OFFICER_ROLES: Readonly<Record<string, string>> = {
  'town moderator': 'town moderator',
  'town clerk': 'town clerk',
  'town treasurer': 'town treasurer',
  lister: 'lister',
  listers: 'lister',
  auditor: 'auditor',
  auditors: 'auditor',
  'town auditor': 'auditor',
  'town auditors': 'auditor',
  'first constable': 'first constable',
};

const CITY_OFFICER_ROLES: Readonly<Record<string, string>> = {
  'city treasurer': 'city treasurer',
  'city assessor': 'city assessor',
  'village presiding officer': 'village presiding officer',
  'village clerk': 'village clerk',
  'village treasurer': 'village treasurer',
  'village collector of taxes': 'village collector of taxes',
};

export const VT_RESULTS_CONTEST_RULES: readonly VtResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:u\.? ?s\.?|united states) (?:senator|senate)|senator in congress`),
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
      String.raw`(?:u\.? ?s\.?|united states) (?:representative|house)|representative (?:to|in) congress`,
    ),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-house',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'governor',
    test: rx('governor'),
    resolve: statewideByTitle('governor', 'governor of vermont'),
  },
  {
    id: 'lieutenant-governor',
    test: rx(String.raw`(?:lieutenant|lt\.?) governor`),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of vermont'),
  },
  {
    id: 'secretary-of-state',
    test: rx('secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'secretary of state of vermont'),
  },
  {
    id: 'state-treasurer',
    test: rx(String.raw`(?:state )?treasurer`),
    resolve: (m, row, parse) => {
      if (row.district_text !== null || row.jurisdiction_text !== null) return null;
      return statewideByTitle('state-treasurer', 'state treasurer of vermont')(m, row, parse);
    },
  },
  {
    id: 'auditor-of-accounts',
    test: rx(String.raw`auditor of accounts|state auditor`),
    resolve: statewideByTitle('statewide-executive-other', 'auditor of accounts of vermont'),
  },
  {
    id: 'attorney-general',
    test: rx('attorney general'),
    resolve: statewideByTitle('attorney-general', 'attorney general of vermont'),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senat(?:e|or)`),
    resolve: (_m, row, parse) => resolveLegislative('state-senate', row, parse),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state (?:representative|house)`),
    resolve: (_m, row, parse) => resolveLegislative('state-house', row, parse),
  },
  {
    id: 'county-office',
    test: rx(
      String.raw`(?:(?<county>.+?) county |county )?(?<role>sheriff|state'?s attorney|high bailiff|assistant judges?|probate judge|judge of probate)`,
    ),
    resolve: (m, row, parse) => {
      const role = COUNTY_ROLES[group(m, 'role')];
      const namedCounty = group(m, 'county');
      const county =
        namedCounty !== ''
          ? vtCounty({ ...row, district_text: namedCounty }, parse)
          : vtCounty(row, parse);
      if (role === undefined || county === null) return null;
      const expected = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === role.officeTypeId &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'justice-of-the-peace',
    test: rx(String.raw`justices? of the peace`),
    resolve: (_m, row, parse) => {
      const placeRaw = row.district_text ?? row.jurisdiction_text ?? '';
      const unit = vtMunicipality(placeRaw, parse);
      if (unit === null) return null;
      const expected = `justice of the peace, ${normaliseOfficeText(unit.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-mayor',
    test: rx('mayor'),
    resolve: (_m, row, parse) => {
      const unit = vtMunicipality(row.district_text ?? row.jurisdiction_text ?? '', parse, [
        'city',
      ]);
      if (unit === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-council',
    test: rx(
      String.raw`(?:city council(?:or| member)?|alderm[ae]n)(?:,? (?<seat>(?:city district|ward) 0*\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const unit = vtMunicipality(row.jurisdiction_text ?? row.district_text ?? '', parse, [
        'city',
      ]);
      if (unit === null) return null;
      const candidates = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council',
      );
      const seatRaw =
        group(m, 'seat') ||
        (/\b(?:city district|ward) 0*\d{1,2}\b/iu.exec(
          normaliseOfficeText(row.district_text ?? ''),
        )?.[0] ??
          '');
      if (seatRaw !== '') {
        const seatNorm = seatRaw.replace(/\b0+(\d+)/u, '$1');
        return pickOne(
          candidates.filter((office) => normaliseOfficeText(office.title).endsWith(seatNorm)),
          row,
          parse,
        );
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'town-selectboard',
    test: rx(String.raw`selectboard(?: member)?|selectm[ae]n`),
    resolve: (_m, row, parse) => {
      const unit = vtMunicipality(row.district_text ?? row.jurisdiction_text ?? '', parse, [
        'township',
      ]);
      if (unit === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'township-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'town-officer',
    test: rx(
      String.raw`(?<role>town moderator|town clerk|town treasurer|listers?|(?:town )?auditors?|first constable)`,
    ),
    resolve: (m, row, parse) => {
      const prefix = TOWN_OFFICER_ROLES[group(m, 'role')];
      const unit = vtMunicipality(row.district_text ?? row.jurisdiction_text ?? '', parse, [
        'township',
      ]);
      if (prefix === undefined || unit === null) return null;
      const expected = `${prefix}, ${normaliseOfficeText(unit.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'township-officer' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-officer',
    test: rx(
      String.raw`(?<role>city treasurer|city assessor|village presiding officer|village clerk|village treasurer|village collector of taxes)`,
    ),
    resolve: (m, row, parse) => {
      const prefix = CITY_OFFICER_ROLES[group(m, 'role')];
      const unit = vtMunicipality(row.district_text ?? row.jurisdiction_text ?? '', parse, [
        'city',
      ]);
      if (prefix === undefined || unit === null) return null;
      const expected = `${prefix}, ${normaliseOfficeText(unit.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:board of )?school (?:directors?|commissioners?)|school board(?: member)?`,
    ),
    resolve: (_m, row, parse) => {
      const raw = row.district_text ?? row.jurisdiction_text ?? '';
      const strip = (value: string) =>
        normaliseOfficeText(value)
          .replace(/\s+(?:union |town |city )?school district$/u, '')
          .replace(/^st\.?\s+/u, 'saint ')
          .trim();
      const wanted = strip(raw);
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'school_district' && strip(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'school-board',
        ),
        row,
        parse,
      );
    },
  },
];

/** The first rule whose test matches the normalised Vermont contest name; null when none matches. */
export function vtResultsRuleOf(
  contestName: string,
): { rule: VtResultsContestRule; match: RegExpExecArray } | null {
  const text = vtContestText(contestName);
  if (text === '') return null;
  for (const rule of VT_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The slug of the one non-placeholder Vermont office a results contest places; null when none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'VT') return null;
  const found = vtResultsRuleOf(row.office_text);
  if (found === null) return null;
  return found.rule.resolve(found.match, row, parse);
}
