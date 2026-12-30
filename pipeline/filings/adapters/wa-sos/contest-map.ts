// The Washington contest map: deterministic rules from a list row's office text to one s04-expand
// office. Each rule names a jurisdiction and an office role, then places the row in the one
// office of that jurisdiction with that role and seat or district label; a row no rule places, or
// that several offices fit, keeps a null hint and the worker's matcher takes it.
//
// The rules are written over the titles of the state's s04-expand offices, one per government
// type that has offices, in the order specific to general; the list's own office texts replace
// them when the adapter is built on a list.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { senateSeatOfYear } from '../../../sources/state-results/contest-maps/senate.ts';
import {
  evaluateWaCountyTitleGuard,
  isAmbiguousWaCommissionerHeading,
} from '../../../sources/state-results/wa.ts';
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
        waSeatLabel(m.groups?.['label'] ?? null),
      );
    },
  };
}

/** The one qualifying non-placeholder office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** Normalise VoteWA seat labels (`Position No. 4`, `- Position No. 4`, `#4`, `Dept. 2`, `At-Large`) to template labels. */
function waSeatLabel(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = raw
    .replace(/^[-, ]+/u, '')
    .replace(/\bpos(?:ition)?\.?\s*(?:no\.?\s*)?#?0*(\d{1,2})\b/iu, 'position $1')
    .replace(/\bdist(?:rict)?\.?\s*(?:no\.?\s*)?#?0*(\d{1,2})\b/iu, 'district $1')
    .replace(/\bdept\.?\s*(?:no\.?\s*)?#?0*(\d{1,2})\b/iu, 'department $1')
    .replace(/\bward\s*(?:no\.?\s*)?#?0*(\d{1,2})\b/iu, 'ward $1')
    .replace(/\bat[- ]large\b/iu, 'at large')
    .replace(/^(?:no\.?\s*)?#?0*(\d{1,2})$/iu, 'position $1')
    .trim();
  return cleaned === '' ? null : cleaned;
}

/** `, label`, `- label`, or ` label` after the role, as a list writes the district beside the office or in its own column. */
const LABEL = '(?:(?:\\s*-\\s*|,?\\s+)(?<label>.+))?';
const COMMISSIONER = `(?<role>commissioner)${LABEL}$`;

export const WA_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: /^(?:u\.? ?s\.?|united states) senator$/u,
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === 'state:WA' &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      ) ?? senateSeatOfYear(row, parse),
  },
  {
    id: 'us-house',
    test: /^(?:congressional district 0*(?<n>\d{1,2}) (?:u\.? ?s\.?|united states) representative|(?:u\.? ?s\.?|united states) representative,? (?:congressional )?district 0*(?<m>\d{1,2}))$/u,
    resolve: (m, row, parse) => {
      const num = Number(m.groups?.['n'] ?? m.groups?.['m'] ?? '');
      if (!Number.isSafeInteger(num) || num < 1 || num > 10) return null;
      const key = `tiger:cd:53${String(num).padStart(2, '0')}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === 'state:WA' &&
            office.officeTypeId === 'us-house' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'state-senate',
    test: /^(?:legislative district 0*(?<n>\d{1,2}) state senator|state senator,? (?:legislative )?district 0*(?<m>\d{1,2}))$/u,
    resolve: (m, row, parse) => {
      const num = Number(m.groups?.['n'] ?? m.groups?.['m'] ?? '');
      if (!Number.isSafeInteger(num) || num < 1 || num > 49) return null;
      const key = `tiger:sldu:53${String(num).padStart(3, '0')}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === 'state:WA' &&
            office.officeTypeId === 'state-senate' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'state-house',
    test: /^(?:legislative district 0*(?<n>\d{1,2}) state representative,? (?:pos\.?|position) (?<p>[12])|state representative,? (?:legislative )?district 0*(?<m>\d{1,2}),? (?:pos\.?|position) (?<q>[12]))$/u,
    resolve: (m, row, parse) => {
      const num = Number(m.groups?.['n'] ?? m.groups?.['m'] ?? '');
      const pos = m.groups?.['p'] ?? m.groups?.['q'] ?? '';
      if (!Number.isSafeInteger(num) || num < 1 || num > 49 || (pos !== '1' && pos !== '2')) {
        return null;
      }
      const key = `tiger:sldl:53${String(num).padStart(3, '0')}`;
      const suffix = `, position ${pos}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === 'state:WA' &&
            office.officeTypeId === 'state-house' &&
            office.districtKey === key &&
            normaliseOfficeText(office.title).endsWith(suffix),
        ),
        row,
        parse,
      );
    },
  },
  rule(
    'statewide',
    'state',
    new RegExp(
      `^(?<role>governor|lieutenant governor|secretary of state|attorney general|state treasurer|state auditor|commissioner of public lands|superintendent of public instruction|insurance commissioner)${LABEL}$`,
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
    'hospital-district',
    'special_district',
    new RegExp(`^(?<jurisdiction>.*\\bhospital district\\b.*?) ${COMMISSIONER}`, 'u'),
  ),
  rule(
    'conservation-district',
    'special_district',
    new RegExp(
      `^(?<jurisdiction>.*\\bconservation district\\b.*?) (?<role>supervisor)${LABEL}$`,
      'u',
    ),
  ),
  {
    id: 'superior-court',
    test: /^(?:superior court judge,?\s*(?<place>.+?)|(?<county>.+? county)\s+superior court judge(?:(?:\s*-\s*|,?\s+)(?<label>.+))?)$/u,
    resolve(m, row, parse) {
      const place = m.groups?.['place'];
      if (place !== undefined) {
        const wanted = labelKey(`superior court judge, ${waSeatLabel(place) ?? place}`);
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === 'trial-judge' &&
              labelKey(office.title) === wanted,
          ),
          row,
          parse,
        );
      }
      const county = m.groups?.['county'];
      if (county === undefined) return null;
      const seat = waSeatLabel(m.groups?.['label'] ?? null);
      const wanted = labelKey(
        seat === null
          ? `superior court judge, ${county}`
          : `superior court judge, ${county}, ${seat}`,
      );
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            labelKey(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-district',
    test: new RegExp(
      `^(?<jurisdiction>.+?) (?:school board (?:member )?director|school director|director)${LABEL}$`,
      'u',
    ),
    resolve(m, _row, parse) {
      const rawJurisdiction = m.groups?.['jurisdiction'];
      if (rawJurisdiction === undefined) return null;
      const label = waSeatLabel(m.groups?.['label'] ?? null);
      const direct = placeOffice(parse, 'school_district', rawJurisdiction, 'director', label);
      if (direct !== null) return direct;
      const stripped = rawJurisdiction
        .replace(/\bschool dist\.?(?:\s*(?:no\.?|#))?\s*\d{1,4}$/u, 'school district')
        .replace(/\bschool district(?:\s*(?:no\.?|#))?\s*\d{1,4}$/u, 'school district')
        .trim();
      return stripped === rawJurisdiction
        ? null
        : placeOffice(parse, 'school_district', stripped, 'director', label);
    },
  },
  rule(
    'county',
    'county',
    new RegExp(
      `^(?<jurisdiction>.+? county) (?<role>commissioner|assessor|auditor|clerk|coroner|prosecuting attorney|sheriff|treasurer|executive|council ?member|district court judge)${LABEL}$`,
      'u',
    ),
  ),
  {
    id: 'municipality',
    test: /^(?:(?<kind>city|town) of (?<place>.+?)|(?<jurisdiction>.+? (?:city|town))) (?:(?:\k<kind> )?(?<role>mayor|treasurer|council president|council members?|councilmembers?|councilperson|council(?:man|men)|council))(?:(?:\s*-\s*|,?\s+)(?<label>.+))?$/u,
    resolve(m, _row, parse) {
      const place = m.groups?.['place'];
      const kind = m.groups?.['kind'];
      const jurisdiction =
        place !== undefined && kind !== undefined
          ? `${place} ${kind}`
          : (m.groups?.['jurisdiction'] ?? null);
      const rawRole = m.groups?.['role'];
      if (jurisdiction === null || rawRole === undefined) {
        return null;
      }
      const role =
        rawRole === 'mayor' || rawRole === 'treasurer' || rawRole === 'council president'
          ? rawRole
          : 'council member';
      const label = waSeatLabel(m.groups?.['label'] ?? null);
      return placeOffice(parse, 'city', jurisdiction, role, label);
    },
  },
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
  // Fail closed on generic authority-absent commissioner headings (e.g. Cowlitz `Commissioner
  // District 1`, Wahkiakum `Commissioner #1`) when no district authority disambiguates them from
  // a PUD / port / fire district race, and enforce Washington county-scope & conflict guards.
  if (row.district_text === null && isAmbiguousWaCommissionerHeading(row.office_text)) {
    return null;
  }
  const reportingCounty =
    row.jurisdiction_text !== null && /\bcounty$/iu.test(row.jurisdiction_text.trim())
      ? row.jurisdiction_text.trim()
      : null;
  const combinedRaw =
    row.district_text === null ? row.office_text : `${row.office_text} ${row.district_text}`;
  if (!evaluateWaCountyTitleGuard(combinedRaw, reportingCounty).ok) {
    return null;
  }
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
