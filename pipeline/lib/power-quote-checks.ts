// Quality guards for template power quotes, municipal city-class citations, and single-load
// office removal share limits. Pure; no I/O.

export type PowerQuoteIssueKind =
  'definition_not_duty' | 'mayor_veto_not_marked' | 'wrong_city_class_citation';

export type PowerQuoteIssue = {
  readonly state: string;
  readonly entryKey: string;
  readonly power: string;
  readonly kind: PowerQuoteIssueKind;
  readonly message: string;
};

export type CheckedPowerEntry = {
  readonly power: string;
  readonly quote: string;
  readonly citation: string;
  readonly role?: 'decides' | 'veto' | undefined;
};

export type CheckedOfficePowers = {
  readonly state: string;
  readonly key: string;
  readonly office_type: string;
  readonly city_class?: string | undefined;
  readonly powers: readonly CheckedPowerEntry[];
};

const DEFINITION_START_PATTERNS: readonly RegExp[] = [
  /^\s*(?:\([a-z0-9]+\)\s*)?["“][^"”]{2,80}["”]\s+means\b/iu,
  /^\s*(?:as\s+used\s+in|for\s+purposes\s+of)\s+[^,]+,\s*(?:the\s+term\s+)?["“']?[^"”',.]{2,60}["”']?\s+means\b/iu,
  /^\s*the\s+term\s+["“][^"”]+["”](?:[^.]{0,120})?\s+means\b/iu,
];

const VETO_ONLY_VERB =
  /\b(?:veto|vetoes|disapprove|sign\s+or\s+veto|approve\s+or\s+veto|approve\s+or\s+disapprove)\b/iu;

const DIRECT_POLICY_TOPIC: Readonly<Record<string, RegExp>> = {
  'zoning-land-use': /\b(?:zoning|zone|land\s+use|subdivision|planning\s+commission|plat)\b/iu,
  'property-tax-levy': /\b(?:tax(?:es|ation)?|levy|millage|appropriation|budget|revenue)\b/iu,
  'police-jail-budget':
    /\b(?:police|law\s+enforcement|marshal|jail|chief\s+of\s+police|appropriation|budget)\b/iu,
  'tax-abatements': /\b(?:abatement|exemption|incentive|tax\s+increment)\b/iu,
  'public-employee-bargaining':
    /\b(?:bargain(?:ing)?|collective|labor|union|employee|personnel|compensation|appoint)\b/iu,
};

/**
 * True when a statutory quote merely defines a term ("X means ...") rather than granting or
 * assigning a duty to the office.
 */
export function isDefinitionOnlyQuote(quote: string): boolean {
  const trimmed = quote.trim();
  if (trimmed === '') return false;
  return DEFINITION_START_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * True when a quote describes only executive sign/veto/disapproval of ordinances or resolutions
 * and does not mention the underlying substantive policy domain for `power`.
 */
export function isExecutiveVetoOnlyQuote(power: string, quote: string): boolean {
  const trimmed = quote.trim();
  if (!VETO_ONLY_VERB.test(trimmed)) return false;
  const topic = DIRECT_POLICY_TOPIC[power];
  if (topic === undefined) return false;
  return !topic.test(trimmed);
}

/**
 * True when `citation` belongs to a specific municipal class statute that conflicts with
 * `cityClass` (e.g., Missouri fourth-class Chapter 79 on a third-class or charter city,
 * Tennessee Mayor-Aldermanic Title 6 Ch. 2-3 on a home-rule/private-act/manager-commission city,
 * Mississippi Code Charter Ch. 21-3 on a mixed-form city, or Pennsylvania Borough Code 8 Pa.C.S.
 * on a non-borough city).
 */
export function isWrongCityClassCitation(
  state: string,
  cityClass: string | undefined,
  citation: string,
): boolean {
  if (cityClass === undefined) return false;
  const st = state.toUpperCase();
  if (st === 'MO') {
    const isFourthClassStatute = /\bRSMo\s+(?:79\.\d+|94\.200)\b/iu.test(citation);
    if (isFourthClassStatute && cityClass !== 'fourth_class') return true;
    const isThirdClassStatute = /\bRSMo\s+(?:77\.\d+|94\.060)\b/iu.test(citation);
    if (isThirdClassStatute && cityClass !== 'third_class') return true;
  }
  if (st === 'TN') {
    const isMayorAldermanic = /\bTenn\.\s*Code\s*Ann\.\s*§?\s*6-(?:2-201|3-106)\b/iu.test(citation);
    if (isMayorAldermanic && cityClass !== 'mayor_aldermanic') return true;
  }
  if (st === 'MS') {
    const isCodeCharter = /\bMiss\.\s*Code\s*Ann\.\s*§?\s*21-3-\d+/iu.test(citation);
    if (isCodeCharter && cityClass !== 'code_charter') return true;
  }
  if (st === 'PA') {
    const isBoroughCode = /\b8\s+Pa\.C\.S\./iu.test(citation);
    if (isBoroughCode && cityClass !== 'borough') return true;
    const isThirdClassCode = /\b11\s+Pa\.C\.S\./iu.test(citation);
    if (isThirdClassCode && cityClass !== 'third_class') return true;
  }
  return false;
}

/**
 * Checks template office power quotes for statutory definitions masquerading as duties,
 * executive veto/sign-only quotes lacking `role: 'veto'`, and wrong-class statutory citations.
 */
export function checkPowerQuoteQuality(
  entries: readonly CheckedOfficePowers[],
): readonly PowerQuoteIssue[] {
  const issues: PowerQuoteIssue[] = [];
  for (const entry of entries) {
    for (const power of entry.powers) {
      if (isDefinitionOnlyQuote(power.quote)) {
        issues.push({
          state: entry.state,
          entryKey: entry.key,
          power: power.power,
          kind: 'definition_not_duty',
          message: `${entry.state}/${entry.key} (${power.power}): quote defines a term rather than stating a duty`,
        });
      }
      if (
        (entry.office_type === 'mayor' || entry.office_type === 'county-executive') &&
        power.role !== 'veto' &&
        isExecutiveVetoOnlyQuote(power.power, power.quote)
      ) {
        issues.push({
          state: entry.state,
          entryKey: entry.key,
          power: power.power,
          kind: 'mayor_veto_not_marked',
          message: `${entry.state}/${entry.key} (${power.power}): executive sign/veto quote must be marked role: veto`,
        });
      }
      if (isWrongCityClassCitation(entry.state, entry.city_class, power.citation)) {
        issues.push({
          state: entry.state,
          entryKey: entry.key,
          power: power.power,
          kind: 'wrong_city_class_citation',
          message: `${entry.state}/${entry.key} (${power.power}): citation ${power.citation} does not fit city_class ${entry.city_class ?? ''}`,
        });
      }
    }
  }
  return issues;
}

/** Maximum share of a state's offices that a single template load may remove (20% guard). */
export const MAX_SINGLE_LOAD_REMOVAL_SHARE = 0.2;

/**
 * True when removing `removedCount` offices from a state with `totalStateOffices` stays strictly
 * below the single-load removal ceiling (default 20%).
 */
export function checkStateRemovalShare(
  removedCount: number,
  totalStateOffices: number,
  maxShare: number = MAX_SINGLE_LOAD_REMOVAL_SHARE,
): boolean {
  if (removedCount < 0 || totalStateOffices <= 0) return false;
  return removedCount / totalStateOffices < maxShare;
}
