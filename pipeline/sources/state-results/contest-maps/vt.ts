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

/** Optional leading/trailing party, term, vote-for, or vacancy modifier from the Vermont archive. */
const LEADING_PARTY =
  /^(?:(?:democratic|republican|progressive|libertarian|green|dem|rep|prog)(?: party)?(?:\s*[-\u2013\u2014:]\s*|\s+))+/u;
const OFFICE_MODIFIER =
  /(?:\s*[-\u2013\u2014,]?\s*(?:\((?:unexpired|partial|special|full|\d+[- ]?(?:year|yr\.?)s?)(?:\s+(?:unexpired\s+)?term|\s+election)?\)|\((?:vote for (?:not more than |up to )?\d+|dem|rep|d|r|democratic|republican|progressive)\)|(?:unexpired|partial|full)\s+(?:\d+[- ]?(?:year|yr\.?)\s+)?term|\d+[- ]?(?:year|yr\.?)s?(?:\s+(?:unexpired\s+)?term)?|(?:balance|remainder) of (?:\d+[- ]?year )?term|for \d+ years?|to fill (?:a )?vacancy|vote for (?:not more than |up to )?\d+|[-\u2013\u2014]\s*(?:democratic|republican|progressive|dem|rep)(?: party)?))$/u;

const WORD_NUMBERS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
};

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** Normalised Vermont contest name with party, vote-for, vacancy, and term modifiers removed. */
export function vtContestText(officeText: string): string {
  let text = normaliseOfficeText(officeText).replace(LEADING_PARTY, '').trim();
  let prev = '';
  while (text !== prev) {
    prev = text;
    text = text.replace(OFFICE_MODIFIER, '').trim();
  }
  return text;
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

/** Fold town/city/village names with St./Saint normalisation while preserving explicit kind when written. */
function foldPlaceBase(raw: string): {
  readonly base: string;
  readonly kind: 'city' | 'township' | null;
  readonly village: boolean;
} {
  let text = normaliseOfficeText(raw);
  let kind: 'city' | 'township' | null = null;
  let village = false;
  if (/^city of /u.test(text)) {
    kind = 'city';
    text = text.replace(/^city of /u, '').trim();
  } else if (/^town of /u.test(text)) {
    kind = 'township';
    text = text.replace(/^town of /u, '').trim();
  } else if (/^village of /u.test(text)) {
    kind = 'city';
    village = true;
    text = text.replace(/^village of /u, '').trim();
  }
  text = text.replace(/^st\.?\s+/u, 'saint ');
  if (/\s+city$/u.test(text)) {
    kind = 'city';
    text = text.replace(/\s+city$/u, '').trim();
  } else if (/\s+town$/u.test(text)) {
    kind = 'township';
    text = text.replace(/\s+town$/u, '').trim();
  } else if (/\s+village$/u.test(text)) {
    kind = 'city';
    village = true;
    text = text.replace(/\s+village$/u, '').trim();
  }
  if (text === 'alburg') text = 'alburgh';
  return { base: text, kind, village };
}

/**
 * The one Vermont city, village, or town matching `raw` (`Middlebury`, `Burlington`, `Barre City`,
 * `Town of Barre`, `St. Albans Town`, `Village of Bellows Falls`). Paired city/town names without
 * an explicit kind remain ambiguous.
 */
function vtMunicipality(
  raw: string,
  parse: ParseContext,
  allowedKinds: readonly ('city' | 'township')[] = ['city', 'township'],
  villageOnly = false,
): ContestJurisdiction | null {
  const { base, kind, village } = foldPlaceBase(raw);
  if (base === '') return null;
  const matches = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'city' && unit.kind !== 'township') return false;
    if (!allowedKinds.includes(unit.kind)) return false;
    if (kind !== null && unit.kind !== kind) return false;
    const folded = foldPlaceBase(unit.name);
    if (villageOnly || village) {
      if (!folded.village) return false;
    } else if (kind === 'city' && folded.village) {
      return false;
    }
    return folded.base === base;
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
  moderator: 'town moderator',
  'town clerk': 'town clerk',
  'town treasurer': 'town treasurer',
  lister: 'lister',
  listers: 'lister',
  'town lister': 'lister',
  'town listers': 'lister',
  'board of listers': 'lister',
  auditor: 'auditor',
  auditors: 'auditor',
  'town auditor': 'auditor',
  'town auditors': 'auditor',
  'board of auditors': 'auditor',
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
    id: 'village-trustee',
    test: rx(String.raw`(?:board of )?village trustees?`),
    resolve: (_m, row, parse) => {
      const unit = vtMunicipality(
        row.district_text ?? row.jurisdiction_text ?? '',
        parse,
        ['city'],
        true,
      );
      if (unit === null) return null;
      const expected = `village trustee, ${normaliseOfficeText(unit.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'city-council' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-council',
    test: rx(
      String.raw`(?:city council(?:or| member)?|council ?member|councilor|alderm[ae]n)(?: at[- ]large)?(?:,? (?<seat>(?:city district|ward) (?:0*\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)))?`,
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
        (/\b(?:city district|ward) (?:0*\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/iu.exec(
          normaliseOfficeText(row.district_text ?? ''),
        )?.[0] ??
          '');
      if (seatRaw !== '') {
        const seatNorm = seatRaw
          .replace(/\b0+(\d+)/u, '$1')
          .replace(
            /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/u,
            (w) => WORD_NUMBERS[w] ?? w,
          );
        return pickOne(
          candidates.filter((office) => normaliseOfficeText(office.title).endsWith(seatNorm)),
          row,
          parse,
        );
      }
      const direct = pickOne(candidates, row, parse);
      if (direct !== null) return direct;
      // Rutland city splits Alderman at large into odd-year and even-year seat groups.
      const year = Number(row.election_date.slice(0, 4));
      if (Number.isInteger(year)) {
        const parity = year % 2 === 0 ? '(even-year seats)' : '(odd-year seats)';
        return pickOne(
          candidates.filter((office) => normaliseOfficeText(office.title).endsWith(parity)),
          row,
          parse,
        );
      }
      return null;
    },
  },
  {
    id: 'town-selectboard',
    test: rx(String.raw`(?:town )?selectboard(?: member)?|board of selectm[ae]n|selectm[ae]n`),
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
      String.raw`(?<role>(?:town )?moderator|town clerk|town treasurer|(?:board of |town )?listers?|(?:board of |town )?auditors?|first constable)`,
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
      String.raw`(?:board of )?school (?:directors?|commissioners?)|school board(?: (?:member|director))?`,
    ),
    resolve: (_m, row, parse) => {
      const raw = row.district_text ?? row.jurisdiction_text ?? '';
      const strip = (value: string) =>
        normaliseOfficeText(value)
          .replace(
            /\s+(?:unified union |regional |union |town |city )?(?:school district|uusd|usd|sd)$/u,
            '',
          )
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
