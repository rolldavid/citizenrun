// The Washington contest map: deterministic rules from a list row's office text to one s04-expand
// office. Each rule names a jurisdiction and an office role, then places the row in the one
// office of that jurisdiction with that role and seat or district label; a row no rule places, or
// that several offices fit, keeps a null hint and the worker's matcher takes it.
//
// The rules are written over the titles of the state's s04-expand offices, one per government
// type that has offices, in the order specific to general; the list's own office texts replace
// them when the adapter is built on a list.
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

/** A seat or district label compared without its punctuation: `district 1, position 1` is `district 1 position 1`. */
function labelKey(label: string): string {
  return normaliseOfficeText(label.replace(/[,.]/gu, ' '));
}

/** An office title less its jurisdiction's name: the role before the first comma, the label after it. */
function titleParts(
  office: ContestOffice,
  jurisdictionName: string | null,
): { role: string; label: string | null } {
  let title = normaliseOfficeText(office.title);
  if (jurisdictionName !== null) {
    const prefix = `${normaliseOfficeText(jurisdictionName)} `;
    if (title.startsWith(prefix)) {
      title = title.slice(prefix.length);
    }
  }
  const comma = title.indexOf(',');
  if (comma === -1) {
    return { role: title, label: null };
  }
  return { role: title.slice(0, comma).trim(), label: labelKey(title.slice(comma + 1)) };
}

/**
 * The slug of the one office qualifying in a jurisdiction of `kind` named `jurisdiction`
 * (normalised name equality; every jurisdiction of the kind when null): its role equals `role`
 * and, when `label` is given, its label equals `label`. Placeholders never qualify. Null for none
 * or several.
 */
function placeOffice(
  parse: ParseContext,
  kind: string,
  jurisdiction: string | null,
  role: string,
  label: string | null,
): string | null {
  const names = new Map<string, string>();
  for (const unit of parse.jurisdictions) {
    if (
      unit.kind === kind &&
      (jurisdiction === null || normaliseOfficeText(unit.name) === jurisdiction)
    ) {
      names.set(unit.key, unit.name);
    }
  }
  const wantedLabel = label === null ? null : labelKey(label);
  const qualifying = parse.offices.filter((office) => {
    if (office.placeholder) {
      return false;
    }
    const name = names.get(office.jurisdictionKey);
    if (name === undefined) {
      return false;
    }
    const parts = titleParts(office, jurisdiction === null ? null : name);
    return parts.role === role && (wantedLabel === null || parts.label === wantedLabel);
  });
  return qualifying.length === 1 ? (qualifying[0]?.slug ?? null) : null;
}

/** A rule whose expression captures `jurisdiction` (absent for a statewide office), `role` and an optional `label`. */
function rule(id: string, kind: string, test: RegExp): ContestRule {
  return {
    id,
    test,
    resolve(m, _row, parse) {
      const role = m.groups?.['role'];
      if (role === undefined) {
        return null;
      }
      return placeOffice(
        parse,
        kind,
        m.groups?.['jurisdiction'] ?? null,
        role,
        m.groups?.['label'] ?? null,
      );
    },
  };
}

/** `, label` or ` label` after the role, as a list writes the district beside the office or in its own column. */
const LABEL = '(?:,? (?<label>.+))?';
const COMMISSIONER = `(?<role>commissioner)${LABEL}$`;

export const WA_CONTEST_RULES: readonly ContestRule[] = [
  rule(
    'statewide',
    'state',
    new RegExp(
      `^(?<role>governor|lieutenant governor|secretary of state|attorney general)${LABEL}$`,
      'u',
    ),
  ),
  rule(
    'party-committee',
    'party',
    new RegExp(`^(?<jurisdiction>.+? party) (?<role>precinct committee officer)${LABEL}$`, 'u'),
  ),
  rule(
    'public-utility-district',
    'special_district',
    new RegExp(`^(?<jurisdiction>.*\\bpublic utility district\\b.*?) ${COMMISSIONER}`, 'u'),
  ),
  rule(
    'fire-protection-district',
    'special_district',
    new RegExp(`^(?<jurisdiction>.*\\bfire protection district\\b.*?) ${COMMISSIONER}`, 'u'),
  ),
  rule(
    'water-sewer-district',
    'special_district',
    new RegExp(
      `^(?<jurisdiction>.*\\b(?:water|sewer)\\b.*?\\bdistrict\\b.*?) ${COMMISSIONER}`,
      'u',
    ),
  ),
  rule(
    'port-district',
    'special_district',
    new RegExp(`^(?<jurisdiction>port of .+?|.*\\bport district\\b.*?) ${COMMISSIONER}`, 'u'),
  ),
  rule(
    'park-and-recreation-district',
    'special_district',
    new RegExp(`^(?<jurisdiction>.*\\bpark and recreation district\\b.*?) ${COMMISSIONER}`, 'u'),
  ),
  rule(
    'cemetery-district',
    'special_district',
    new RegExp(`^(?<jurisdiction>.*\\bcemetery district\\b.*?) ${COMMISSIONER}`, 'u'),
  ),
  rule(
    'school-district',
    'school_district',
    new RegExp(`^(?<jurisdiction>.+?) (?<role>director)${LABEL}$`, 'u'),
  ),
  rule(
    'county',
    'county',
    new RegExp(
      `^(?<jurisdiction>.+? county) (?<role>commissioner|assessor|auditor|clerk|coroner|prosecuting attorney|sheriff|treasurer)${LABEL}$`,
      'u',
    ),
  ),
  rule(
    'municipality',
    'city',
    new RegExp(
      `^(?<jurisdiction>.+? (?:city|town)) (?<role>mayor|treasurer|council member|council president)${LABEL}$`,
      'u',
    ),
  ),
];

/** The office text a rule reads: `normaliseOfficeText` of the office text, with the district text after one space when present. */
function ruleText(row: AllowedFilingRow): string {
  const district = row.district_text === null ? '' : ` ${row.district_text}`;
  return normaliseOfficeText(`${row.office_text}${district}`);
}

/** The district text before the office text (VoteWA writes `CHELAN COUNTY` in its District column and `SHERIFF` as the race); null when there is no district text. */
function districtFirstText(row: AllowedFilingRow): string | null {
  return row.district_text === null
    ? null
    : normaliseOfficeText(`${row.district_text} ${row.office_text}`);
}

/**
 * The slug of the one s04-expand office the first matching rule places; null when no rule matches
 * or a rule finds none or several. The office text then the district text is read first; when no
 * rule matches it, the district text then the office text is read.
 */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const second = districtFirstText(row);
  for (const text of second === null ? [ruleText(row)] : [ruleText(row), second]) {
    for (const contestRule of WA_CONTEST_RULES) {
      const m = contestRule.test.exec(text);
      if (m !== null) {
        return contestRule.resolve(m, row, parse);
      }
    }
  }
  return null;
}
