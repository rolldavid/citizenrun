// Hawaii's results contest map: federal, statewide, legislative, Office of Hawaiian Affairs, and
// explicitly county-qualified local contests from the Office of Elections media files
// (`hi-oe-results`). Every office type and title matches data/templates/HI/*.yaml and s04-expand;
// placeholder offices never qualify. Bare unqualified local headings (`Mayor`, `Councilmember`) are
// left unplaced because media files omit the county column.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:HI';
const STATE_FIPS = '15';

export type HiResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const ROMAN_TO_NUM: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
};

const NUM_TO_ROMAN: Readonly<Record<number, string>> = {
  1: 'i',
  2: 'ii',
  3: 'iii',
  4: 'iv',
  5: 'v',
  6: 'vi',
  7: 'vii',
  8: 'viii',
  9: 'ix',
};

const OHA_RESIDENCY: Readonly<Record<string, string>> = {
  hawaii: 'hawaii resident',
  kauai: 'kauai resident',
  maui: 'maui resident',
  molokai: 'molokai resident',
  oahu: 'oahu resident',
};

const MAUI_RESIDENCY: Readonly<Record<string, string>> = {
  lanai: 'lanai residency seat',
  molokai: 'molokai residency seat',
  'east maui': 'east maui residency seat',
  'west maui': 'west maui residency seat',
  'makawao haiku paia': 'makawao-haiku-paia residency seat',
  upcountry: 'upcountry residency seat',
  'south maui': 'south maui residency seat',
  kahului: 'kahului residency seat',
  'wailuku waihee waikapu': 'wailuku-waihee-waikapu residency seat',
};

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** Strips Hawaiian okina/glottal marks, kahako macrons, and punctuation for diacritic-insensitive matching. */
function foldHiText(text: string): string {
  return normaliseOfficeText(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[ʻ‘’'`]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function foldResidency(text: string): string {
  return foldHiText(text).replace(/[-/]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function parseSmallDistrict(raw: string): number | null {
  const clean = raw.trim().toLowerCase();
  if (clean in ROMAN_TO_NUM) return ROMAN_TO_NUM[clean] ?? null;
  if (/^\d{1,2}$/u.test(clean)) {
    const n = Number(clean);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  return null;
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

function statewideByTitle(officeTypeId: string, title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          foldHiText(office.title) === title,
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
    const raw = group(m, 'n');
    const n = layer === 'cd' ? parseSmallDistrict(raw) : Number(raw);
    if (n === null || !Number.isSafeInteger(n) || n < 1 || n > maxDistrict) return null;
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

function hiCounty(base: string, parse: ParseContext): ContestJurisdiction | null {
  const wanted = `${base} county`;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && foldHiText(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function honoluluCity(parse: ParseContext): ContestJurisdiction | null {
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      (foldHiText(unit.name) === 'honolulu' ||
        foldHiText(unit.name) === 'honolulu city' ||
        foldHiText(unit.name) === 'city and county of honolulu' ||
        foldHiText(unit.name) === 'urban honolulu'),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const DIST_TOKEN = String.raw`(?:district|dist\.?)`;

export const HI_RESULTS_CONTEST_RULES: readonly HiResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:u\.? ?s\.?|united states) (?:senator|senate)`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      ) ?? senateSeatOfYear(row, parse),
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:u\.? ?s\.?|united states) representative(?:,?\s*${DIST_TOKEN}\s*0*(?<n>ii|i|[12]))`,
    ),
    resolve: tigerSeat('us-house', 'cd', 2, 2),
  },
  {
    id: 'governor',
    test: rx(String.raw`governor(?: (?:and|\/) (?:lieutenant|lt\.?) governor)?`),
    resolve: statewideByTitle('governor', 'governor of hawaii'),
  },
  {
    id: 'lieutenant-governor',
    test: rx(String.raw`(?:lieutenant|lt\.?) governor`),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of hawaii'),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senat(?:or|e),?\s*${DIST_TOKEN}\s*0*(?<n>\d{1,2})`),
    resolve: tigerSeat('state-senate', 'sldu', 3, 25),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative,?\s*${DIST_TOKEN}\s*0*(?<n>\d{1,2})`),
    resolve: tigerSeat('state-house', 'sldl', 3, 51),
  },
  {
    id: 'oha-trustee',
    test: rx(
      String.raw`(?:office of hawaiian affairs|oha)(?: trustee)?(?:(?:,|\s*-\s*|\s+)(?:(?<atlarge>at[- ]large)|(?<island>hawaii|kauai|maui|molokai|oahu)(?: island)? resident)(?: trustee)?)`,
    ),
    resolve: (m, row, parse) => {
      const island = group(m, 'island');
      const suffix = group(m, 'atlarge') !== '' ? 'at-large' : OHA_RESIDENCY[island];
      if (suffix === undefined) return null;
      return statewideByTitle(
        'statewide-executive-other',
        `office of hawaiian affairs trustee, ${suffix}`,
      )(m, row, parse);
    },
  },
  {
    id: 'honolulu-mayor',
    test: rx(
      String.raw`(?:mayor,?\s*(?:city (?:and|&) county of )?honolulu|(?:city (?:and|&) county of )?honolulu mayor)`,
    ),
    resolve: (_m, row, parse) => {
      const city = honoluluCity(parse);
      const offices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.officeTypeId === 'mayor' &&
          (city === null || office.jurisdictionKey === city.key) &&
          foldHiText(office.title) === 'mayor of the city and county of honolulu',
      );
      return pickOne(offices, row, parse);
    },
  },
  {
    id: 'county-mayor',
    test: rx(
      String.raw`(?:mayor,?\s*county of (?<c1>hawaii|maui|kauai)|(?<c2>hawaii|maui|kauai) county mayor)`,
    ),
    resolve: (m, row, parse) => {
      const base = group(m, 'c1') || group(m, 'c2');
      const county = hiCounty(base, parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-executive' &&
            foldHiText(office.title) === `${base} county mayor`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'honolulu-prosecuting-attorney',
    test: rx(
      String.raw`(?:prosecuting attorney,?\s*(?:city (?:and|&) county of )?honolulu|(?:city (?:and|&) county of )?honolulu prosecuting attorney)`,
    ),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'district-attorney' &&
            foldHiText(office.title) === 'prosecuting attorney of the city and county of honolulu',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'county-prosecuting-attorney',
    test: rx(
      String.raw`(?:prosecuting attorney,?\s*county of (?<c1>hawaii|kauai)|(?<c2>hawaii|kauai) county prosecuting attorney)`,
    ),
    resolve: (m, row, parse) => {
      const base = group(m, 'c1') || group(m, 'c2');
      const county = hiCounty(base, parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'district-attorney' &&
            foldHiText(office.title) === `${base} county prosecuting attorney`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'honolulu-council',
    test: rx(
      String.raw`(?:council ?member,?\s*(?:city (?:and|&) county of )?honolulu|honolulu city council(?: member)?),?\s*${DIST_TOKEN}\s*0*(?<n>ix|viii|vii|vi|iv|v|iii|ii|i|[1-9])`,
    ),
    resolve: (m, row, parse) => {
      const n = parseSmallDistrict(group(m, 'n'));
      const roman = n === null ? undefined : NUM_TO_ROMAN[n];
      if (roman === undefined) return null;
      const city = honoluluCity(parse);
      const expected = `honolulu city council member, district ${roman}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'city-council' &&
            (city === null || office.jurisdictionKey === city.key) &&
            foldHiText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'hawaii-county-council',
    test: rx(
      String.raw`(?:council ?member,?\s*county of hawaii|hawaii county council(?: member)?),?\s*${DIST_TOKEN}\s*0*(?<n>[1-9])`,
    ),
    resolve: (m, row, parse) => {
      const n = Number(group(m, 'n'));
      const county = hiCounty('hawaii', parse);
      if (county === null || !Number.isSafeInteger(n) || n < 1 || n > 9) return null;
      const expected = `hawaii county council member, district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            foldHiText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'maui-county-council',
    test: rx(
      String.raw`(?:council ?member(?:,?\s*county of maui)?|maui county council(?: member)?)\s*(?:,\s*|\(\s*|-\s*)(?<area>lanai|molokai|east maui|west maui|makawao[- /]haiku[- /]paia|upcountry|south maui|kahului|wailuku[- /]waihee[- /]waikapu)(?: residency(?: seat| area)?)?\s*\)?`,
    ),
    resolve: (m, row, parse) => {
      const seat = MAUI_RESIDENCY[foldResidency(group(m, 'area'))];
      const county = hiCounty('maui', parse);
      if (seat === undefined || county === null) return null;
      const expected = `maui county council member, ${seat}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            foldHiText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'kauai-county-council',
    test: rx(String.raw`(?:council ?member,?\s*county of kauai|kauai county council(?: member)?)`),
    resolve: (_m, row, parse) => {
      const county = hiCounty('kauai', parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            foldHiText(office.title) === 'kauai county council member',
        ),
        row,
        parse,
      );
    },
  },
];

/** The first rule whose test matches the folded contest name, with its match; null when none does. */
export function hiResultsRuleOf(
  contestName: string,
): { rule: HiResultsContestRule; match: RegExpExecArray } | null {
  const text = foldHiText(contestName);
  for (const rule of HI_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The slug of the one Hawaii office a results contest places; null when none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'HI' || row.district_text !== null) return null;
  const found = hiResultsRuleOf(row.office_text);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}
