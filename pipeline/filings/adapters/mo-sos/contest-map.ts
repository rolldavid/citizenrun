// Missouri's contest map (PIPE-filings contest maps): the office headings of the Secretary of State's
// cumulative list placed on the offices of the state's stage outputs. Each rule reads the
// normalised office text; a rule places a row only when exactly one office qualifies (an office with
// an election on the row's date wins a tie of several), else the hint is null and the worker's
// matcher takes the row. Congressional and legislative seats are placed by their TIGER district keys
// (`tiger:cd:29NN` of the 120th Congress layer the base load reads, D-209; `tiger:sldu:29NNN`,
// `tiger:sldl:29NNN`); the statewide offices and the circuit judges by the titles the template
// gives them. The list carries no county or local office: those candidates file with the county
// election authority or the political subdivision.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

export type ContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Missouri's state FIPS code, the prefix of its TIGER district codes. */
export const MO_FIPS = '29';

/** A trailing party label in parentheses, the suffix of a primary pair's office text. */
const SUFFIX = String.raw`(?: \([^()]*\))?`;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})${SUFFIX}$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** The office of a type whose district key is the TIGER key of the district number. */
function tigerSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl') {
  const width = layer === 'cd' ? 2 : 3;
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = Number(named(m, 'number'));
    if (!Number.isInteger(number) || number < 1) {
      return null;
    }
    const key = `tiger:${layer}:${MO_FIPS}${String(number).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) => office.officeTypeId === officeTypeId && office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

/** The offices of the given types whose normalised title is `title`. */
function titled(officeTypeIds: readonly string[], title: string, parse: ParseContext) {
  return parse.offices.filter(
    (office) =>
      officeTypeIds.includes(office.officeTypeId) && normaliseOfficeText(office.title) === title,
  );
}

/** The template's title of each statewide office, by the office words of the list. */
const STATEWIDE_TITLES: Readonly<Record<string, string>> = {
  governor: 'governor of missouri',
  'lieutenant governor': 'lieutenant governor of missouri',
  'secretary of state': 'missouri secretary of state',
  'state treasurer': 'missouri state treasurer',
  'attorney general': 'missouri attorney general',
  'state auditor': 'missouri state auditor',
};

const STATEWIDE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
];

/** The contest rules, in the order they are tried. */
export const MO_SOS_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'statewide',
    test: rx(
      String.raw`(?<office>governor|lieutenant governor|secretary of state|state treasurer|attorney general|state auditor)`,
    ),
    resolve: (m, row, parse) => {
      const title = STATEWIDE_TITLES[named(m, 'office')];
      return title === undefined
        ? null
        : pickOne(titled(STATEWIDE_TYPES, title, parse), row, parse);
    },
  },
  {
    id: 'us-house',
    test: rx(String.raw`u\.s\. representative - district (?<number>\d{1,2})`),
    resolve: tigerSeat('us-house', 'cd'),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senator - district (?<number>\d{1,3})`),
    resolve: tigerSeat('state-senate', 'sldu'),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative - district (?<number>\d{1,3})`),
    resolve: tigerSeat('state-house', 'sldl'),
  },
  {
    // A circuit with several judges names the division; the template titles each division's seat
    // `Circuit Judge, Circuit <n>, Division <d>`. A circuit whose seats the law names otherwise
    // (Circuit 19's by the year each was first elected) has no such title: the circuit's offices
    // with an election on the row's date are then the candidates, and more than one gives null.
    id: 'circuit-judge-division',
    test: rx(String.raw`circuit judge - circuit (?<circuit>\d{1,2}) division (?<division>\d{1,2})`),
    resolve: (m, row, parse) => {
      const circuit = String(Number(named(m, 'circuit')));
      const division = String(Number(named(m, 'division')));
      const exact = titled(
        ['trial-judge'],
        `circuit judge, circuit ${circuit}, division ${division}`,
        parse,
      );
      if (exact.length > 0) {
        return pickOne(exact, row, parse);
      }
      const prefix = `circuit judge, circuit ${circuit}, `;
      return pickOne(
        parse.offices.filter(
          (office) =>
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title).startsWith(prefix) &&
            parse.elections.some(
              (election) =>
                election.officeSlug === office.slug && election.date === row.election_date,
            ),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'circuit-judge',
    test: rx(String.raw`circuit judge - circuit (?<circuit>\d{1,2})`),
    resolve: (m, row, parse) =>
      pickOne(
        titled(
          ['trial-judge'],
          `circuit judge, circuit ${String(Number(named(m, 'circuit')))}`,
          parse,
        ),
        row,
        parse,
      ),
  },
];

/** The first rule whose test matches the office text, with its match; null when none does. */
function firstMatch(officeText: string): { rule: ContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(officeText);
  for (const rule of MO_SOS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      return { rule, match };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = firstMatch(row.office_text);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}

/** The id of the first rule whose test matches the office text; null when none does. */
export function contestRuleOf(officeText: string): string | null {
  return firstMatch(officeText)?.rule.id ?? null;
}

/**
 * The district words of an office heading as the list writes them (`DISTRICT 1`, `District 12`,
 * `Circuit 11 Division 1`, `Circuit 36`); null for an office with none.
 */
export function moDistrictText(officeText: string): string | null {
  const written = officeText.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const match =
    /\b(Circuit \d{1,2}(?: Division \d{1,2})?)\b/iu.exec(written) ??
    /\b(District \d{1,3})\b/iu.exec(written);
  return match?.[1] ?? null;
}
