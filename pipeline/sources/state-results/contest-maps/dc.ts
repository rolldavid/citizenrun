// District of Columbia results contest map: Delegate, Mayor, Council (Chairman, At-Large, Wards
// 1-8), Attorney General, State Board of Education (At-Large and Wards 1-8), and Advisory
// Neighborhood Commissioners (Single Member Districts including cross-ward SMDs).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveAncFiling } from '../../../filings/adapters/dc-boe-anc/contest-map.ts';
import { resolveOffice as resolveGeneralFiling } from '../../../filings/adapters/dc-boe-general/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';

const STATE_KEY = 'state:DC';
const STATE_FIPS = '11';
const DELEGATE_DISTRICT = `tiger:cd:${STATE_FIPS}98`;
const CITY_KEY = 'census:124214';

export type DcResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|shadow|united states senator|us senator|u\.s\. senator|united states representative|ballot (?:measure|question)|initiative|referendum|charter amendment|recall|national committe|state committee|democratic state committee|republican committee)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|d\.?c\.? statehood green|statehood green|libertarian|nonpartisan|dem|rep|stg|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|d\.?c\.? statehood green|statehood green|libertarian|nonpartisan|dem|rep|stg|lib)(?: party)?|\s*\((?:democratic|republican|statehood green|libertarian|dem|rep|stg|lib|d|r|g|l)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy))+$/u;

const SPELLED_WARD_NUMBERS: Readonly<Record<string, string>> = Object.freeze({
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
});

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bd\.?\s*c\.?\s+/gu, 'dc ')
    .replace(
      /\bward\s+(one|two|three|four|five|six|seven|eight)\b/gu,
      (_match, word: string) => `ward ${SPELLED_WARD_NUMBERS[word] ?? word}`,
    )
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(PARTY_TAIL, '')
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

function readWard(m: RegExpExecArray, row: AllowedFilingRow): number | null {
  const fromTitle = m.groups?.['n'] ?? '';
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 && n <= 8 ? n : null;
  }
  if (row.district_text === null) return null;
  const parsed = /^(?:ward )?0*([1-8])$/u.exec(normaliseOfficeText(row.district_text))?.[1];
  return parsed === undefined ? null : Number(parsed);
}

function statewideByTitle(title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

function statewideByType(officeTypeId: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId,
      ),
      row,
      parse,
    );
}

function smdOf(office: ContestOffice): string | null {
  const m = /, single member district (\S+)$/u.exec(normaliseOfficeText(office.title));
  return m?.[1] ?? null;
}

function resolveSmd(rawSmd: string, row: AllowedFilingRow, parse: ParseContext): string | null {
  const clean = normaliseOfficeText(rawSmd).replace(/\s+/gu, '');
  const cross = /^([1-8])\/([1-8])([a-z][0-9]{2})$/u.exec(clean);
  const candidates = (ids: readonly string[]) =>
    parse.offices.filter((office) => {
      const smd = smdOf(office);
      return (
        !office.placeholder &&
        office.officeTypeId === 'city-council' &&
        office.jurisdictionKey === CITY_KEY &&
        smd !== null &&
        ids.includes(smd)
      );
    });
  if (cross?.[1] && cross[2] && cross[3]) {
    const exact = candidates([`${cross[1]}/${cross[2]}${cross[3]}`]);
    return pickOne(exact.length > 0 ? exact : candidates([`${cross[1]}${cross[3]}`]), row, parse);
  }
  if (/^[1-8][a-z][0-9]{2}$/u.test(clean)) {
    return pickOne(candidates([clean]), row, parse);
  }
  return null;
}

export const DC_RESULTS_CONTEST_RULES: readonly DcResultsContestRule[] = [
  {
    id: 'delegate',
    test: rx('delegate to the (?:us )?house of representatives(?: from the district of columbia)?'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'us-house' &&
            office.districtKey === DELEGATE_DISTRICT,
        ),
        row,
        parse,
      ),
  },
  {
    id: 'mayor',
    test: rx('mayor(?: of the district of columbia)?'),
    resolve: statewideByType('mayor'),
  },
  {
    id: 'council-chair',
    test: rx('(?:chairman|chair)(?: of the council(?: of the district of columbia)?| council)'),
    resolve: statewideByTitle('chairman of the council of the district of columbia'),
  },
  {
    id: 'council-at-large',
    test: rx(
      String.raw`(?:at[- ]large member of the council(?: of the district of columbia)?|council(?:member| member)? at[- ]large)`,
    ),
    resolve: statewideByTitle('at-large member of the council of the district of columbia'),
  },
  {
    id: 'council-ward',
    test: rx(
      String.raw`(?:ward (?<n>[1-8]) member of the council(?: of the district of columbia)?|council(?:member| member)?(?: of the district of columbia)?(?: ward (?<n2>[1-8]))?)`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || m.groups?.['n2'] || '' },
      }) as RegExpExecArray;
      const ward = readWard(merged, row);
      if (ward === null) return null;
      const districtKey = `tiger:sldu:${STATE_FIPS}${String(ward).padStart(3, '0')}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'state-senate' &&
            office.districtKey === districtKey,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'attorney-general',
    test: rx('attorney general(?: (?:for|of) the district of columbia)?'),
    resolve: statewideByType('attorney-general'),
  },
  {
    id: 'sboe-at-large',
    test: rx(
      String.raw`(?:at[- ]large member of the state board of education|state board of education at[- ]large(?: member)?)`,
    ),
    resolve: statewideByTitle('state board of education, at-large member'),
  },
  {
    id: 'sboe-ward',
    test: rx(
      String.raw`(?:ward (?<n>[1-8]) member of the state board of education|state board of education(?: member)?(?: ward (?<n2>[1-8]))?)`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || m.groups?.['n2'] || '' },
      }) as RegExpExecArray;
      const ward = readWard(merged, row);
      if (ward === null) return null;
      const title = `state board of education, ward ${String(ward)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'state-education-board' &&
            normaliseOfficeText(office.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'anc-smd',
    test: rx(
      String.raw`(?:advisory neighborhood commission(?:er)?|anc)(?:[\s-]+(?:single member district|smd))?(?:[\s-]+(?<smd>[1-8](?:/[1-8])?[a-z][0-9]{2})(?:\s+\k<smd>)?)?`,
    ),
    resolve: (m, row, parse) => {
      const smd = m.groups?.['smd'] || row.district_text || '';
      return smd === '' ? null : resolveSmd(smd, row, parse);
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'DC') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const direct = resolveGeneralFiling(row, parse) ?? resolveAncFiling(row, parse);
  if (direct !== null) return direct;
  const text = cleanHeading(row.office_text);
  for (const rule of DC_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
