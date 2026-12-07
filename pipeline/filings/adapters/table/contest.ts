// The contest map of a configured table adapter (PIPE-filings contest maps): the configuration's
// ordered rules take the office text, and the district text when a rule names one, to a template
// office key; the office is then the one office of that type in the list's or the row's
// jurisdiction (and district) among the state's stage outputs, whose slug the registry gave. A row
// no rule places, or that two offices fit, has office hint null and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRuleConfig, TableAdapterConfig } from './config.ts';

/** The fields of a rule the matcher reads. */
type RuleText = Pick<ContestRuleConfig, 'office_text' | 'district_text'>;

export type RuleMatch<R> = {
  readonly rule: R;
  readonly office: RegExpExecArray;
  readonly district: RegExpExecArray | null;
};

const compiled = new Map<string, RegExp>();

/** The rule's pattern compiled once, with the `u` flag (and `i` for `caseless`). */
function rx(source: string, caseless = false): RegExp {
  const key = `${caseless ? 'i' : '-'}${source}`;
  let found = compiled.get(key);
  if (found === undefined) {
    found = new RegExp(source, caseless ? 'iu' : 'u');
    compiled.set(key, found);
  }
  return found;
}

/** The first rule, in order, whose office pattern matches the normalised office text and whose district pattern (when it has one) matches the normalised district text; null when none does. */
export function firstRuleMatch<R extends RuleText>(
  rules: readonly R[],
  officeText: string,
  districtText: string | null,
): RuleMatch<R> | null {
  const office = normaliseOfficeText(officeText);
  const district = districtText === null ? '' : normaliseOfficeText(districtText);
  for (const rule of rules) {
    const officeMatch = rx(rule.office_text).exec(office);
    if (officeMatch === null) {
      continue;
    }
    if (rule.district_text === undefined) {
      return { rule, office: officeMatch, district: null };
    }
    const districtMatch = rx(rule.district_text).exec(district);
    if (districtMatch !== null) {
      return { rule, office: officeMatch, district: districtMatch };
    }
  }
  return null;
}

/** The template office key the first matching rule gives; null when no rule matches. */
export function templateOfficeKey(
  rules: readonly ContestRuleConfig[],
  officeText: string,
  districtText: string | null,
): string | null {
  return firstRuleMatch(rules, officeText, districtText)?.rule.office_key ?? null;
}

/**
 * The district label (`District 4`, `Ward 2`) the first matching rule captures as its `district`
 * group from the office text, as the list writes it; null when no rule captures one. For a list
 * with no district column.
 */
export function districtLabelOf(
  rules: readonly ContestRuleConfig[],
  officeText: string,
): string | null {
  const found = firstRuleMatch(rules, officeText, null);
  if (found === null) {
    return null;
  }
  const written = officeText.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const label = rx(found.rule.office_text, true).exec(written)?.groups?.['district'];
  return label === undefined || label.trim() === '' ? null : label.trim();
}

/** The number a label or title ends with (`district 012` is 12), or null. */
function trailingNumber(text: string): number | null {
  const match = /(\d+)$/u.exec(text.trim());
  return match === null ? null : Number(match[1]);
}

/** The words a place name may be written with in the stage outputs: `Durham County`, `Raleigh city`. */
const PLACE_KINDS = [
  '',
  ' county',
  ' city',
  ' town',
  ' village',
  ' township',
  ' borough',
  ' parish',
  ' municipality',
];

/** The state's jurisdictions a written place name names (`durham`, `city of raleigh`). */
function jurisdictionsNamed(parse: ParseContext, place: string): ContestJurisdiction[] {
  const name = normaliseOfficeText(place);
  if (name === '') {
    return [];
  }
  const names = new Set(PLACE_KINDS.map((kind) => `${name}${kind}`));
  const prefixed = /^(city|town|village|township|borough) of (.+)$/u.exec(name);
  if (prefixed !== null) {
    names.add(`${prefixed[2] ?? ''} ${prefixed[1] ?? ''}`);
  }
  return parse.jurisdictions.filter((unit) => names.has(normaliseOfficeText(unit.name)));
}

/** The office's district number: its district's name's trailing number, else its title's. */
function officeNumber(office: ContestOffice, parse: ParseContext): number | null {
  const district = parse.districts.find((candidate) => candidate.key === office.districtKey);
  const fromDistrict = district === undefined ? null : trailingNumber(district.name);
  return fromDistrict ?? trailingNumber(normaliseOfficeText(office.title));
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

/**
 * The office slug of a row: the first matching rule's key, in the list's jurisdiction (its
 * `jurisdiction_key`; a state-wide list leaves the jurisdiction open) or the row's (the rule's
 * `jurisdiction` group, else the row's jurisdiction text, by name within the state), narrowed by the
 * rule's `district` group to the office of that number. Null when no rule matches or not exactly
 * one office fits.
 */
export function resolveTableOffice(
  config: Pick<TableAdapterConfig, 'contest_rules' | 'jurisdiction_key'>,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const found = firstRuleMatch(config.contest_rules, row.office_text, row.district_text);
  if (found === null) {
    return null;
  }
  const label = found.district?.groups?.['district'] ?? found.office.groups?.['district'];
  const number = label === undefined || label === '' ? null : trailingNumber(label);
  if (label !== undefined && label !== '' && number === null) {
    return null;
  }
  let units: Set<string> | null = null;
  if (found.rule.jurisdiction === 'row') {
    const place = found.office.groups?.['jurisdiction'] ?? row.jurisdiction_text;
    if (place === null) {
      return null;
    }
    units = new Set(jurisdictionsNamed(parse, place).map((unit) => unit.key));
    if (units.size === 0) {
      return null;
    }
  } else if (config.jurisdiction_key !== null) {
    units = new Set([config.jurisdiction_key]);
  }
  const offices = parse.offices.filter(
    (office) =>
      office.officeTypeId === found.rule.office_key &&
      (units === null || units.has(office.jurisdictionKey)) &&
      (number === null || officeNumber(office, parse) === number),
  );
  return pickOne(offices, row, parse);
}
