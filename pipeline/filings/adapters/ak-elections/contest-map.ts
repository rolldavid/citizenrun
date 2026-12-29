// Alaska's contest map (PIPE-filings contest maps): the contest headings of the Division of
// Elections' list placed on the offices of the state's stage outputs. Each rule reads the normalised
// office text; a rule places a row only when exactly one office qualifies (an office with an
// election on the row's date wins a tie of several), else the hint is null and the worker's matcher
// takes the row. The at-large House seat is `tiger:cd:0200`; the lettered Senate and numbered House
// districts are placed by the GEOIDs the state's district label mapper gives (`tiger:sldu:0200A`,
// `tiger:sldl:02001`); the Governor, the Lieutenant Governor and the Supreme Court by the titles the
// template gives them. The superior and district court headings place no office: the template holds
// no trial judge's seat yet, so their rows keep a null hint; nor does a Court of Appeals heading,
// which no saved list has shown. The contests have no party
// (the top-four primary): the lookup never reads the row's party.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { toGeoid } from '../../../sources/openstates-districts/ak.ts';

export type ContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** The congressional district key of the at-large seat. */
export const AK_AT_LARGE_KEY = 'tiger:cd:0200';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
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

/** The offices of a type with the given district key. */
function seated(officeTypeId: string, districtKey: string, parse: ParseContext) {
  return parse.offices.filter(
    (office) => office.officeTypeId === officeTypeId && office.districtKey === districtKey,
  );
}

/** The offices of the given type whose normalised title is `title`. */
function titled(officeTypeId: string, title: string, parse: ParseContext) {
  return parse.offices.filter(
    (office) => office.officeTypeId === officeTypeId && normaliseOfficeText(office.title) === title,
  );
}

/** A legislative seat through the district label mapper: the list zero-pads House numbers (`01`). */
function legislative(chamber: 'upper' | 'lower') {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const written = named(m, 'label');
    const label = chamber === 'lower' ? String(Number(written)) : written.toUpperCase();
    const geoid = toGeoid(chamber, label);
    if (geoid === null) {
      return null;
    }
    const layer = chamber === 'upper' ? 'sldu' : 'sldl';
    const type = chamber === 'upper' ? 'state-senate' : 'state-house';
    return pickOne(seated(type, `tiger:${layer}:${geoid}`, parse), row, parse);
  };
}

/** The contest rules, in the order they are tried. */
export const AK_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'governor',
    test: rx('governor'),
    resolve: (_m, row, parse) =>
      pickOne(titled('governor', 'governor of alaska', parse), row, parse),
  },
  {
    id: 'lieutenant-governor',
    test: rx('lieutenant governor'),
    resolve: (_m, row, parse) =>
      pickOne(
        titled('statewide-executive-other', 'lieutenant governor of alaska', parse),
        row,
        parse,
      ),
  },
  {
    // Two seats; the one with an election on the row's date is the contest.
    id: 'us-senate',
    test: rx('united states senator'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx('united states representative'),
    resolve: (_m, row, parse) => pickOne(seated('us-house', AK_AT_LARGE_KEY, parse), row, parse),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`senate district (?<label>[a-z])`),
    resolve: legislative('upper'),
  },
  {
    id: 'state-house',
    test: rx(String.raw`house district (?<label>\d{1,2})`),
    resolve: legislative('lower'),
  },
  {
    id: 'supreme-court',
    test: rx('supreme court'),
    resolve: (_m, row, parse) =>
      pickOne(
        titled('state-appellate-judge', 'justice of the alaska supreme court', parse),
        row,
        parse,
      ),
  },
];

/** The first rule whose test matches the office text, with its match; null when none does. */
function firstMatch(officeText: string): { rule: ContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(officeText);
  for (const rule of AK_CONTEST_RULES) {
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
 * The district words of a contest heading as the list writes them (`DISTRICT A`, `DISTRICT 01`,
 * the judicial district's number of a trial court, `COURT 03`); null for a statewide contest.
 */
export function akDistrictText(officeText: string): string | null {
  const written = officeText.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const match =
    /\b(DISTRICT [A-Z0-9]{1,2})$/iu.exec(written) ?? /\b(COURT \d{1,2})$/iu.exec(written);
  return match?.[1] ?? null;
}
