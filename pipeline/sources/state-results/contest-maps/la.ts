// Louisiana results contest map: places federal, statewide, appellate and district court judicial,
// legislative, parish, consolidated city-parish, parish party executive committee, soil and water
// conservation, school board, and municipal contests from Louisiana Secretary of State election
// results exports onto non-placeholder offices in the parse context.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import {
  normalizeLaCourtSeatLabel,
  normalizeLaJusticeSeatLabel,
  stripLaSeatCountNote,
} from '../../../lib/la-seat-label.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:LA';
const STATE_FIPS = '22';

/** One family of Louisiana results contest names: its matcher over normalised text and resolver. */
export type LaResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Judicial district numbers 1..42 as the English ordinal words used in office titles. */
const ORDINAL_WORDS: readonly string[] = [
  '',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
  'twenty-first',
  'twenty-second',
  'twenty-third',
  'twenty-fourth',
  'twenty-fifth',
  'twenty-sixth',
  'twenty-seventh',
  'twenty-eighth',
  'twenty-ninth',
  'thirtieth',
  'thirty-first',
  'thirty-second',
  'thirty-third',
  'thirty-fourth',
  'thirty-fifth',
  'thirty-sixth',
  'thirty-seventh',
  'thirty-eighth',
  'thirty-ninth',
  'fortieth',
  'forty-first',
  'forty-second',
];

const WORD_TO_ORDINAL: Readonly<Record<string, number>> = Object.fromEntries(
  ORDINAL_WORDS.slice(1).map((word, index) => [word, index + 1]),
);

/** Non-office ballot propositions, millage renewals, bond measures, and presidential contests. */
const NON_OFFICE_PATTERN =
  /\b(?:mills?|bond|proposition|prop\.?\s*no\.?|amendment|s&u tax|sales tax|parcel fee|service charge|recall|presidential|president and vice|electors?)\b/iu;

/** Trailing closed-primary party suffix attached after a contest or district qualifier. */
const PARTY_SUFFIX =
  /(?:\s*-\s*|\s+)(?:democratic|republican|libertarian|green|independent|no party) party$/u;
const PARTY_PAREN_OR_CODE =
  /(?:\s*\((?:dem|rep|lib|grn|democratic|republican)\)|\s*-\s*(?:dem|rep))$/u;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** Trailing unexpired/term/special modifiers on Louisiana contest titles. */
const TERM_MODIFIER =
  /(?:\s*\((?:unexpired|partial|special|\d+[- ]year)(?:\s+term)?\)|\s+(?:unexpired|partial)\s+(?:\d+[- ]year\s+)?term)$/u;

/** Normalised contest text combining office and district text, with closed-primary party and term tails removed. */
export function laContestText(row: AllowedFilingRow): string {
  const combined =
    row.district_text === null ? row.office_text : `${row.office_text} ${row.district_text}`;
  return normaliseOfficeText(stripLaSeatCountNote(combined))
    .replace(PARTY_SUFFIX, '')
    .replace(PARTY_PAREN_OR_CODE, '')
    .replace(TERM_MODIFIER, '')
    .trim();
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

/** Canonical parish name key: handles Parish suffix, St./Saint, De Soto/DeSoto, La Salle/LaSalle. */
function parishKey(name: string): string {
  return normaliseOfficeText(name)
    .replace(/^parish of /u, '')
    .replace(/\s+parish$/u, '')
    .replace(/^st\.?\s+/u, 'saint ')
    .replace(/^de soto$/u, 'desoto')
    .replace(/^la salle$/u, 'lasalle')
    .trim();
}

/** Canonical municipality name key: strips leading City/Town/Village of and trailing kind words. */
function placeKey(name: string): string {
  return normaliseOfficeText(name)
    .replace(/^(?:city|town|village) of /u, '')
    .replace(/\s+(?:city|town|village)$/u, '')
    .replace(/^st\.?\s+/u, 'saint ')
    .replace(/^de soto$/u, 'desoto')
    .replace(/^la salle$/u, 'lasalle')
    .trim();
}

/** District number from named capture `n` or ordinal capture `o`, bounded to [1, max]. */
function districtNumber(m: RegExpExecArray, max: number): number | null {
  const raw = group(m, 'n') || group(m, 'o');
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : null;
}

/** TIGER district seat lookup for federal and legislative offices. */
function tigerSeat(
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  width: 2 | 3,
  maxDistrict: number,
) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = districtNumber(m, maxDistrict);
    if (n === null) return null;
    const districtKey = `tiger:${layer}:${STATE_FIPS}${String(n).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          office.districtKey === districtKey,
      ),
      row,
      parse,
    );
  };
}

/** Statewide multi-district board/court seat whose title ends with `district <n>`. */
function statewideDistrictSeat(officeTypeId: string, maxDistrict: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = districtNumber(m, maxDistrict);
    if (n === null) return null;
    const suffix = `district ${String(n)}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title).endsWith(suffix),
      ),
      row,
      parse,
    );
  };
}

/** Parish county units matching `namedParish` or `row.jurisdiction_text`. */
function parishUnits(
  parse: ParseContext,
  namedParish: string,
  row: AllowedFilingRow,
): ContestJurisdiction[] {
  const raw = namedParish !== '' ? namedParish : (row.jurisdiction_text ?? '');
  const wanted = parishKey(raw);
  if (wanted === '') return [];
  return parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && parishKey(unit.name) === wanted,
  );
}

/** Municipality units matching an explicit place name, district qualifier, or row jurisdiction. */
function municipalityUnits(
  parse: ParseContext,
  explicitPlace: string,
  row: AllowedFilingRow,
): ContestJurisdiction[] {
  const raw = explicitPlace !== '' ? explicitPlace : (row.jurisdiction_text ?? '');
  if (raw.trim() === '') return [];
  const norm = normaliseOfficeText(raw);
  const typed = /^(?<kind>city|town|village) of (?<place>.+)$/u.exec(norm);
  const explicitKind = typed?.groups?.['kind'] ?? null;
  const wanted = placeKey(raw);
  if (wanted === '') return [];
  return parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'city') return false;
    const unitNorm = normaliseOfficeText(unit.name);
    if (explicitKind !== null && !unitNorm.endsWith(` ${explicitKind}`)) {
      // Allow Census entries that omit or differ on kind only when exact kind match fails later.
      return placeKey(unit.name) === wanted && !/\s+(?:city|town|village)$/u.test(unitNorm);
    }
    return placeKey(unit.name) === wanted;
  });
}

const CONSOLIDATED_PARISH_CITY_KEY: Readonly<Record<string, string>> = {
  'east baton rouge': 'baton rouge',
  lafayette: 'lafayette',
  terrebonne: 'houma',
  orleans: 'new orleans',
};

/** Parish units, including consolidated city-parish municipal units when no county unit exists. */
function parishOrConsolidatedUnits(
  parse: ParseContext,
  namedParish: string,
  row: AllowedFilingRow,
): ContestJurisdiction[] {
  const counties = parishUnits(parse, namedParish, row);
  if (counties.length > 0) return counties;
  const raw = namedParish !== '' ? namedParish : (row.jurisdiction_text ?? '');
  const wanted = parishKey(raw);
  const cityKey = CONSOLIDATED_PARISH_CITY_KEY[wanted];
  if (cityKey === undefined) return [];
  return parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && placeKey(unit.name) === cityKey,
  );
}

/** Matches one seat-labeled office among candidates using the canonical seat label suffix. */
function narrowByCanonicalSeat(
  candidates: readonly ContestOffice[],
  canonicalSeat: string | null,
): readonly ContestOffice[] {
  if (canonicalSeat === null) return candidates;
  const normSeat = normaliseOfficeText(canonicalSeat);
  return candidates.filter((office) => {
    const normTitle = normaliseOfficeText(office.title);
    return normTitle.endsWith(`, ${normSeat}`) || normTitle.endsWith(` ${normSeat}`);
  });
}
function officesIn(
  parse: ParseContext,
  units: readonly ContestJurisdiction[],
  keep: (office: ContestOffice) => boolean,
): ContestOffice[] {
  const keys = new Set(units.map((unit) => unit.key));
  return parse.offices.filter(
    (office) => !office.placeholder && keys.has(office.jurisdictionKey) && keep(office),
  );
}

/** Parse a judicial district number (`21st`, `21`, `twenty-first`) into 1..42. */
function judicialDistrictNumber(raw: string): number | null {
  const norm = normaliseOfficeText(raw);
  if (norm in WORD_TO_ORDINAL) return WORD_TO_ORDINAL[norm] ?? null;
  const numMatch = /^0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(norm);
  if (numMatch?.[1] === undefined) return null;
  const n = Number(numMatch[1]);
  return Number.isSafeInteger(n) && n >= 1 && n <= 42 ? n : null;
}

const STATEWIDE_OFFICES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly title: string }>
> = {
  governor: { officeTypeId: 'governor', title: 'governor' },
  'lieutenant governor': {
    officeTypeId: 'statewide-executive-other',
    title: 'lieutenant governor',
  },
  'lt governor': {
    officeTypeId: 'statewide-executive-other',
    title: 'lieutenant governor',
  },
  'lt. governor': {
    officeTypeId: 'statewide-executive-other',
    title: 'lieutenant governor',
  },
  'secretary of state': {
    officeTypeId: 'secretary-of-state',
    title: 'secretary of state',
  },
  'attorney general': {
    officeTypeId: 'attorney-general',
    title: 'attorney general',
  },
  treasurer: { officeTypeId: 'state-treasurer', title: 'state treasurer' },
  'state treasurer': { officeTypeId: 'state-treasurer', title: 'state treasurer' },
  'commissioner of insurance': {
    officeTypeId: 'insurance-commissioner',
    title: 'commissioner of insurance',
  },
  'insurance commissioner': {
    officeTypeId: 'insurance-commissioner',
    title: 'commissioner of insurance',
  },
  'commissioner of agriculture and forestry': {
    officeTypeId: 'statewide-executive-other',
    title: 'commissioner of agriculture and forestry',
  },
  'commissioner of agriculture & forestry': {
    officeTypeId: 'statewide-executive-other',
    title: 'commissioner of agriculture and forestry',
  },
  'agriculture commissioner': {
    officeTypeId: 'statewide-executive-other',
    title: 'commissioner of agriculture and forestry',
  },
};

const PARISH_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly title: string }>
> = {
  sheriff: { officeTypeId: 'sheriff', title: 'sheriff' },
  assessor: { officeTypeId: 'county-assessor', title: 'assessor' },
  'tax assessor': { officeTypeId: 'county-assessor', title: 'assessor' },
  'clerk of court': { officeTypeId: 'county-clerk', title: 'clerk of court' },
  'clerk of district court': { officeTypeId: 'county-clerk', title: 'clerk of court' },
  coroner: { officeTypeId: 'county-row-other', title: 'coroner' },
  'district attorney': { officeTypeId: 'district-attorney', title: 'district attorney' },
};

const DISTRICT = String.raw`,? (?:district|dist\.?) 0*(?<n>\d{1,3})`;

function ordinalDistrict(kind: string): string {
  return String.raw` 0*(?<o>\d{1,3})(?:st|nd|rd|th) ${kind} district`;
}

/** Whether a row refers to East Baton Rouge Parish / City of Baton Rouge. */
function isEastBatonRouge(namedPlace: string, row: AllowedFilingRow): boolean {
  for (const candidate of [namedPlace, row.jurisdiction_text ?? '', row.district_text ?? '']) {
    const key = placeKey(candidate).replace(/\s+parish$/u, '');
    if (
      key === 'east baton rouge' ||
      key === 'baton rouge' ||
      key === 'parish of east baton rouge'
    ) {
      return true;
    }
  }
  return false;
}

export const LA_RESULTS_CONTEST_RULES: readonly LaResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx(
      String.raw`(?:u\.? ?s\.?|united states) (?:senator|senate)(?:,? class (?<class>[23]))?`,
    ),
    resolve: (m, row, parse) => {
      const seatClass = group(m, 'class');
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate' &&
            (seatClass === '' || normaliseOfficeText(office.title).endsWith(`class ${seatClass}`)),
        ),
        row,
        parse,
      );
      return placed ?? (seatClass === '' ? senateSeatOfYear(row, parse) : null);
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:(?:u\.? ?s\.?|united states) representative|representative in congress)(?:(?:,? congressional)?${DISTRICT}|${ordinalDistrict('congressional')})`,
    ),
    resolve: tigerSeat('us-house', 'cd', 2, 6),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`state (?:senator|senate)(?:(?:,? senatorial)?${DISTRICT}|${ordinalDistrict('senatorial')})`,
    ),
    resolve: tigerSeat('state-senate', 'sldu', 3, 39),
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`state (?:representative|house)(?:(?:,? representative)?${DISTRICT}|${ordinalDistrict('representative')})`,
    ),
    resolve: tigerSeat('state-house', 'sldl', 3, 105),
  },
  {
    id: 'statewide',
    test: rx(
      String.raw`(?<role>governor|lieutenant governor|lt\.? governor|secretary of state|attorney general|(?:state )?treasurer|commissioner of insurance|insurance commissioner|commissioner of agriculture (?:and|&) forestry|agriculture commissioner)`,
    ),
    resolve: (m, row, parse) => {
      const spec = STATEWIDE_OFFICES[group(m, 'role')];
      if (spec === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === spec.officeTypeId &&
            normaliseOfficeText(office.title) === spec.title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'public-service-commission',
    test: rx(
      String.raw`(?:public service commission(?:er)?|psc)(?:${DISTRICT}| 0*(?<o>\d{1,2})(?:st|nd|rd|th)(?: (?:psc|public service commission(?:er)?))? district)`,
    ),
    resolve: statewideDistrictSeat('utility-commission', 5),
  },
  {
    id: 'state-education-board',
    test: rx(
      String.raw`(?:(?:member,? (?:of )?)?(?:state )?board of elementary and secondary education|(?:member,? )?bese(?: member)?)(?:${DISTRICT}| 0*(?<o>\d{1,2})(?:st|nd|rd|th)(?: bese)? district)`,
    ),
    resolve: statewideDistrictSeat('state-education-board', 8),
  },
  {
    id: 'supreme-court',
    test: rx(
      String.raw`(?:(?:associate |chief )?justice,? (?:of the )?(?:louisiana )?supreme court|supreme court justice)(?:${DISTRICT}| 0*(?<o>\d{1,2})(?:st|nd|rd|th)(?: supreme court)? district)`,
    ),
    resolve: statewideDistrictSeat('state-appellate-judge', 7),
  },
  {
    id: 'district-court-magistrate',
    test: rx(
      String.raw`magistrate judge,?\s+(?:(?<jd>\d{1,2}(?:st|nd|rd|th)|[a-z-]+) (?:judicial district(?: court)?|jdc)|(?:judicial district(?: court)?|jdc) (?<jd2>\d{1,2}))`,
    ),
    resolve: (m, row, parse) => {
      const num = judicialDistrictNumber(group(m, 'jd') || group(m, 'jd2'));
      if (num === null) return null;
      const word = ORDINAL_WORDS[num];
      if (word === undefined || word === '') return null;
      const expected = `magistrate judge, ${word} judicial district court`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'district-court-judge',
    test: rx(
      String.raw`(?:district (?:court )?judge|judge,? district court),?\s+(?:(?<jd>\d{1,2}(?:st|nd|rd|th)|[a-z-]+) (?:judicial district(?: court)?|jdc)|(?:judicial district(?: court)?|jdc) (?<jd2>\d{1,2}))(?:(?:,?\s+(?:es|election section)\s+[a-z0-9-]+)?(?:,?\s+(?:subdistrict|subd\.?)\s+[a-z0-9-]+)?(?:,?\s+(?:div(?:ision|\.)?|sec(?:tion|\.)?)\s+(?<div>[a-z0-9]+))?)?`,
    ),
    resolve: (m, row, parse) => {
      const num = judicialDistrictNumber(group(m, 'jd') || group(m, 'jd2'));
      if (num === null) return null;
      const word = ORDINAL_WORDS[num];
      if (word === undefined || word === '') return null;
      const div = group(m, 'div').toLowerCase();
      const baseTitle = `judge, ${word} judicial district court`;
      if (div !== '') {
        const divMatches = parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === `${baseTitle}, division ${div}`,
        );
        if (divMatches.length > 0) return pickOne(divMatches, row, parse);
      }
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === baseTitle,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'ebr-mayor-president',
    test: rx(
      String.raw`mayor[- ]president(?:,? (?:(?:parish of |city of )?(?<place>east baton rouge(?: parish)?|baton rouge)))?`,
    ),
    resolve: (m, row, parse) => {
      if (!isEastBatonRouge(group(m, 'place'), row)) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'mayor' &&
            normaliseOfficeText(office.title) ===
              'mayor-president of the city of baton rouge and parish of east baton rouge',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'ebr-metropolitan-council',
    test: rx(
      String.raw`(?:metro|metropolitan) council(?:man|woman|member| member)?${DISTRICT}(?:,? (?:(?:parish of |city of )?(?<place>east baton rouge(?: parish)?|baton rouge)))?`,
    ),
    resolve: (m, row, parse) => {
      if (!isEastBatonRouge(group(m, 'place'), row)) return null;
      const n = districtNumber(m, 12);
      if (n === null) return null;
      const expected = `metropolitan council of the parish of east baton rouge and the city of baton rouge, district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'city-council' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'parish-office',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?(?<role>sheriff|tax assessor|assessor|clerk of (?:district )?court|coroner|district attorney)(?:,? (?:\d{1,2}(?:st|nd|rd|th) judicial district|parish of .+?))?`,
    ),
    resolve: (m, row, parse) => {
      const role = PARISH_ROLES[group(m, 'role')];
      if (role === undefined) return null;
      const rawParish = group(m, 'parish') || (row.jurisdiction_text ?? '');
      const wantedParish = parishKey(rawParish);
      if (wantedParish === '') return null;
      const byCounty = officesIn(
        parse,
        parishUnits(parse, group(m, 'parish'), row),
        (office) =>
          office.officeTypeId === role.officeTypeId &&
          normaliseOfficeText(office.title).endsWith(role.title),
      );
      // Consolidated parishes (East Baton Rouge, Lafayette) host their parish offices on the
      // consolidated city jurisdiction, titled `<Parish> Parish <Role>`.
      const byTitle = parse.offices.filter((office) => {
        if (office.placeholder || office.officeTypeId !== role.officeTypeId) return false;
        const norm = normaliseOfficeText(office.title);
        if (!norm.endsWith(` ${role.title}`)) return false;
        const prefix = norm.slice(0, -role.title.length).trim();
        return parishKey(prefix) === wantedParish;
      });
      const merged = new Map<string, ContestOffice>();
      for (const office of [...byCounty, ...byTitle]) merged.set(office.slug, office);
      return pickOne([...merged.values()], row, parse);
    },
  },
  {
    id: 'parish-council',
    test: rx(
      String.raw`(?!.*\b(?:city|town|village) of\b)(?:(?<parish>.+?) (?:parish )?)?(?:(?:parish council|police jury)(?: member|man|woman)?|police juror|parish council(?:man|men|woman|women| ?members?)|(?:council ?members?|council(?:man|men|woman|women)|commissioners?))(?:,? (?:at[- ]large|(?<kind>district|dist\.?|ward|division|div\.?) 0*(?<seat>[a-z0-9]+(?:-[a-z0-9]+)?)))?(?:,? (?:parish of .+?))?`,
    ),
    resolve: (m, row, parse) => {
      const candidates = officesIn(
        parse,
        parishUnits(parse, group(m, 'parish'), row),
        (office) => office.officeTypeId === 'county-commission',
      );
      const seat = group(m, 'seat');
      if (seat !== '') {
        const kind = group(m, 'kind');
        const label = kind.startsWith('ward')
          ? 'ward'
          : kind.startsWith('div')
            ? 'division'
            : 'district';
        const suffix = `${label} ${/^\d+$/u.test(seat) ? String(Number(seat)) : seat.toLowerCase()}`;
        return pickOne(
          candidates.filter((office) => normaliseOfficeText(office.title).endsWith(suffix)),
          row,
          parse,
        );
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'parish-president',
    test: rx(String.raw`(?:(?<parish>.+?) parish )?parish president`),
    resolve: (m, row, parse) =>
      pickOne(
        officesIn(
          parse,
          parishUnits(parse, group(m, 'parish'), row),
          (office) => office.officeTypeId === 'county-executive',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'parish-executive-committee',
    test: rx(
      String.raw`(?:member,? )?(?<party>dpec|rpec|(?:democratic|republican) parish executive committee)(?: member)?,?\s+(?:(?:member )?at[- ]large|parishwide)(?:,? (?:parish of )?(?<parish>.+?)(?: parish)?)?`,
    ),
    resolve: (m, row, parse) => {
      const wantedParish = parishKey(group(m, 'parish') || (row.jurisdiction_text ?? ''));
      if (wantedParish === '') return null;
      const partyWord = group(m, 'party').startsWith('d') ? 'democratic' : 'republican';
      return pickOne(
        parse.offices.filter((office) => {
          if (office.placeholder || office.officeTypeId !== 'party-committee') return false;
          const norm = normaliseOfficeText(office.title);
          const suffix = ` ${partyWord} party executive committee, member at large`;
          if (!norm.endsWith(suffix)) return false;
          return parishKey(norm.slice(0, -suffix.length)) === wantedParish;
        }),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?(?:(?:member|mbr\.?)(?:(?:\(s\)|s)?(?:,? of|,)|,? of|,)? )?school b(?:oar)?d(?: member)?(?:,? (?:at[- ]large|(?:ward \d{1,2},?\s+)?(?<kind>district|dist\.?|ward|subdistrict|subd\.?) 0*(?<seat>[a-z0-9]+(?:-[a-z0-9]+)?)))?(?:,? (?:city|town) of (?<city>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = group(m, 'city');
      let units: ContestJurisdiction[];
      if (city !== '') {
        const wantedCity = placeKey(city);
        units = parse.jurisdictions.filter(
          (unit) =>
            unit.kind === 'school_district' &&
            placeKey(
              normaliseOfficeText(unit.name).replace(
                /\s+(?:community |city )?school (?:district|system|board)$/u,
                '',
              ),
            ) === wantedCity,
        );
      } else {
        const parishes = parishUnits(parse, group(m, 'parish'), row);
        const wanted = new Set(parishes.map((unit) => parishKey(unit.name)));
        units = parse.jurisdictions.filter((unit) => {
          if (unit.kind !== 'school_district') return false;
          const base = normaliseOfficeText(unit.name).replace(
            /\s+(?:school (?:district|board|system)|parish school board)$/u,
            '',
          );
          return wanted.has(parishKey(base));
        });
      }
      const candidates = officesIn(
        parse,
        units,
        (office) => office.officeTypeId === 'school-board',
      );
      const seat = group(m, 'seat');
      if (seat !== '' && candidates.length > 1) {
        const label = group(m, 'kind').startsWith('ward') ? 'ward' : 'district';
        const suffix = `${label} ${/^\d+$/u.test(seat) ? String(Number(seat)) : seat.toLowerCase()}`;
        const narrowed = candidates.filter((office) =>
          normaliseOfficeText(office.title).endsWith(suffix),
        );
        if (narrowed.length > 0) return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'soil-water-conservation',
    test: rx(
      String.raw`(?:soil (?:and|&) water conservation(?: district)? )?supervisor(?:,? (?<district>.+? soil (?:and|&) water conservation district))?`,
    ),
    resolve: (m, row, parse) => {
      const raw = group(m, 'district') || (row.jurisdiction_text ?? '');
      const strip = (value: string) =>
        normaliseOfficeText(value)
          .replace(/\s+soil (?:and|&) water conservation district$/u, '')
          .trim();
      const wanted = strip(raw);
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'special_district' && strip(unit.name) === wanted,
      );
      return pickOne(
        officesIn(
          parse,
          units,
          (office) => office.officeTypeId === 'soil-water-conservation-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?justices?(?:\(s\))? of the peace(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const candidates = officesIn(
        parse,
        parishOrConsolidatedUnits(parse, group(m, 'parish'), row),
        (office) =>
          (office.officeTypeId === 'justice-of-the-peace' ||
            office.officeTypeId === 'trial-judge') &&
          /\bjustice of the peace\b/iu.test(normaliseOfficeText(office.title)),
      );
      const seatRaw = row.district_text ?? group(m, 'rest');
      const seat = seatRaw === '' ? null : normalizeLaJusticeSeatLabel(seatRaw);
      if (seat !== null) {
        const narrowed = narrowByCanonicalSeat(candidates, seat);
        return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'constable',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?(?<cityprefix>city )?constables?(?:\(s\))?(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const seatRaw = row.district_text ?? group(m, 'rest');
      const placeMatch = /\b(?:city|town|village) of ([^,]+)$/iu.exec(seatRaw);
      if (group(m, 'cityprefix') !== '' || /\bcity court\b/iu.test(seatRaw)) {
        const units = municipalityUnits(parse, placeMatch?.[0] ?? '', row);
        const cityCandidates = officesIn(
          parse,
          units,
          (office) =>
            (office.officeTypeId === 'city-officer' ||
              office.officeTypeId === 'county-row-other') &&
            /\bconstable\b/iu.test(normaliseOfficeText(office.title)),
        );
        const seat = normalizeLaJusticeSeatLabel(seatRaw);
        const placed = pickOne(narrowByCanonicalSeat(cityCandidates, seat), row, parse);
        if (placed !== null) return placed;
      }
      const candidates = officesIn(
        parse,
        parishOrConsolidatedUnits(parse, group(m, 'parish'), row),
        (office) =>
          office.officeTypeId === 'county-row-other' &&
          /\bconstable\b/iu.test(normaliseOfficeText(office.title)),
      );
      const seat = seatRaw === '' ? null : normalizeLaJusticeSeatLabel(seatRaw);
      if (seat !== null) {
        return pickOne(narrowByCanonicalSeat(candidates, seat), row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'city-court',
    test: rx(
      String.raw`(?<role>city (?:court )?judge(?:,? city court)?|judge,? city court|city marshal|marshal,? city court|clerk(?: of city court)?)(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const role = group(m, 'role');
      const rest = row.district_text ?? group(m, 'rest');
      if (role === 'clerk' && !/\bcity court\b/iu.test(rest)) return null;
      const placeMatch = /\b(?:city|town|village) of ([^,]+)$/iu.exec(rest);
      const explicitPlace =
        placeMatch?.[0] ?? (/\bbaton rouge$/iu.test(rest) ? 'City of Baton Rouge' : '');
      const units = municipalityUnits(parse, explicitPlace, row);
      if (units.length === 0) return null;
      const isJudge = /judge/u.test(role);
      const isClerk = /clerk/u.test(role);
      const candidates = officesIn(parse, units, (office) => {
        const norm = normaliseOfficeText(office.title);
        if (isJudge) return office.officeTypeId === 'trial-judge' && /\bcity judge\b/u.test(norm);
        if (isClerk) {
          return office.officeTypeId === 'city-officer' && /\bclerk of city court\b/u.test(norm);
        }
        return office.officeTypeId === 'city-officer' && /\bcity marshal\b/u.test(norm);
      });
      const seat = isClerk ? normalizeLaJusticeSeatLabel(rest) : normalizeLaCourtSeatLabel(rest);
      return pickOne(narrowByCanonicalSeat(candidates, seat), row, parse);
    },
  },
  {
    id: 'greater-lafourche-port-commission',
    test: rx(
      String.raw`(?:(?:member|port commissioner),? )?greater lafourche port commission(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const units = parse.jurisdictions.filter(
        (unit) =>
          unit.kind === 'special_district' &&
          normaliseOfficeText(unit.name) === 'greater lafourche port commission',
      );
      if (units.length === 0) return null;
      const candidates = officesIn(
        parse,
        units,
        (office) => office.officeTypeId === 'special-district-other',
      );
      const seatRaw = row.district_text ?? group(m, 'rest');
      const seat = seatRaw === '' ? null : normalizeLaCourtSeatLabel(seatRaw);
      if (seat !== null) {
        return pickOne(narrowByCanonicalSeat(candidates, seat), row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'municipal',
    test: rx(
      String.raw`(?<role>mayor(?:-president)?|chief of police|marshal|council ?members?|council(?:man|men|woman|women)|alder(?:man|men|woman|women)|select(?:man|men)|trustees?)(?:,? (?:(?<atlarge>at[- ]large)(?:,? (?:division|div\.?) (?<atdiv>[a-z0-9]+))?|(?:single member )?(?<kind>district|dist\.?|ward|division|div\.?|subdistrict|subd\.?|seat) 0*(?<seat>[a-z0-9]+(?:-[a-z0-9]+)?)))?(?:,? (?<place>(?:city|town|village) of .+))?`,
    ),
    resolve: (m, row, parse) => {
      const role = group(m, 'role');
      const units = municipalityUnits(parse, group(m, 'place'), row);
      if (units.length === 0) return null;
      let keep: (office: ContestOffice) => boolean;
      if (role === 'mayor' || role === 'mayor-president') {
        keep = (office) => office.officeTypeId === 'mayor';
      } else if (role === 'chief of police' || role === 'marshal') {
        keep = (office) => {
          const norm = normaliseOfficeText(office.title);
          return norm.endsWith('chief of police') || norm.endsWith('marshal');
        };
      } else {
        keep = (office) => office.officeTypeId === 'city-council';
      }
      const candidates = officesIn(parse, units, keep);
      const seat = group(m, 'seat');
      if (seat !== '' && candidates.length > 1) {
        const kind = group(m, 'kind');
        const label = kind.startsWith('ward')
          ? 'ward'
          : kind.startsWith('div')
            ? 'division'
            : 'district';
        const suffix = `${label} ${/^\d+$/u.test(seat) ? String(Number(seat)) : seat.toLowerCase()}`;
        const narrowed = candidates.filter((office) =>
          normaliseOfficeText(office.title).endsWith(suffix),
        );
        if (narrowed.length > 0) return pickOne(narrowed, row, parse);
      }
      if (group(m, 'atlarge') !== '' && candidates.length > 1) {
        const narrowed = candidates.filter((office) =>
          /\bat[- ]large\b/iu.test(normaliseOfficeText(office.title)),
        );
        if (narrowed.length > 0) return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
];

/** The first rule whose test matches the normalised contest text; null when none matches. */
export function laResultsRuleOf(
  row: AllowedFilingRow,
): { rule: LaResultsContestRule; match: RegExpExecArray } | null {
  const text = laContestText(row);
  if (text === '' || NON_OFFICE_PATTERN.test(text)) return null;
  for (const rule of LA_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The slug of the one non-placeholder Louisiana office a results contest places; null when none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'LA') return null;
  const found = laResultsRuleOf(row);
  if (found === null) return null;
  return found.rule.resolve(found.match, row, parse);
}
