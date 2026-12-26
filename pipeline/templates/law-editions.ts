// Edition-staleness checks and official non-California second-publisher helpers for law grounding:
// 1. Flags known superseded constitutional PDF editions (such as Georgia's 2016 Constitution PDF)
//    so a quote check does not silently treat amended constitutional text as current law.
// 2. Official City of New York Charter PDF fallback for American Legal NYC Charter URLs, guarded
//    to exclude pay amounts and section 4 (mayor term) which require current primary text.
// 3. Missouri Blue Book Chapter 5 judicial circuit county-assignment parser covering all 115
//    Missouri counties (including distinct St. Louis City and St. Louis County rows).
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_IDS = ['nyc-charter-pdf', 'mo-bluebook-judicial'] as const;

// --- Superseded law edition guard -----------------------------------------------------------

export type SupersededEditionWarning = {
  readonly state: string;
  readonly editionYear: number;
  readonly url: string;
  readonly reason: string;
  readonly citationAffected: boolean;
};

type SupersededEditionRule = {
  readonly state: string;
  readonly editionYear: number;
  readonly urlPattern: RegExp;
  readonly affectedCitationPattern: RegExp;
  readonly reason: string;
};

const SUPERSEDED_EDITION_RULES: readonly SupersededEditionRule[] = [
  {
    state: 'GA',
    editionYear: 2016,
    urlPattern: /legis\.ga\.gov\/.*2ga-const-\(v2\)-2016-pdf\.pdf/iu,
    affectedCitationPattern:
      /Art\.\s*VI,\s*Sec\.\s*(?:IV,\s*Para\.\s*I\b|VII,\s*Para\.\s*II\(a\))/iu,
    reason:
      'Georgia 2016 Constitution PDF predates amendments establishing shared equity jurisdiction (Business Court and Tax Court) and updated judicial qualifications.',
  },
  {
    state: 'TN',
    editionYear: 2014,
    urlPattern: /(?:capitol\.tn\.gov|knoxcounty\.org)\/.*constitution.*\.pdf/iu,
    affectedCitationPattern: /Art\.\s*(?:I,\s*Sec\.\s*33|III,\s*Sec\.\s*12|IX,\s*Sec\.\s*1)\b/iu,
    reason:
      'Static Tennessee Constitution PDF copy predates the 2022 constitutional amendments and should be verified against the current edition.',
  },
];

/**
 * Checks whether a cited statutory or constitutional URL points to a known superseded edition.
 * Returns a structured warning with `citationAffected` set when the specific citation was amended.
 */
export function detectSupersededLawEdition(
  url: string,
  citation?: string | null,
): SupersededEditionWarning | null {
  for (const rule of SUPERSEDED_EDITION_RULES) {
    if (!rule.urlPattern.test(url)) continue;
    const citationAffected =
      citation !== null && citation !== undefined && rule.affectedCitationPattern.test(citation);
    return {
      state: rule.state,
      editionYear: rule.editionYear,
      url,
      reason: rule.reason,
      citationAffected,
    };
  }
  return null;
}

export type CitedEditionInput = {
  readonly path: string;
  readonly sourceUrl: string;
  readonly citation?: string | null;
};

/** Audits a list of cited template nodes and returns warnings for any superseded law editions. */
export function auditSupersededLawEditions(
  nodes: readonly CitedEditionInput[],
): readonly (SupersededEditionWarning & { readonly path: string })[] {
  const warnings: (SupersededEditionWarning & { readonly path: string })[] = [];
  for (const node of nodes) {
    const warning = detectSupersededLawEdition(node.sourceUrl, node.citation);
    if (warning !== null) {
      warnings.push({ ...warning, path: node.path });
    }
  }
  return warnings;
}

// --- NYC Charter official PDF fallback ------------------------------------------------------

export const NYC_CHARTER_PDF_URL =
  'https://www.nyc.gov/assets/brooklyncb9/downloads/pdf/newyorkcity-ny-1.pdf';

const NYC_AMLEGAL_PATTERN =
  /^https:\/\/codelibrary\.amlegal\.com\/codes\/newyorkcity\/latest\/NYCcharter\//iu;
const NYC_SECTION_4_PATTERN = /\b(?:charter\s+)?(?:§+|sec(?:tion)?\.?)\s*4\b(?!\d)/iu;
const NYC_PAY_PATH_PATTERN = /(?:^|\.)pay(?:_range)?(?:\.|$)/iu;

export type NycCharterQuoteCheck = {
  readonly path: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly citation?: string | null;
};

/**
 * Returns the official City of New York Charter PDF URL when `node` cites the American Legal NYC
 * Charter and is eligible for the city PDF fallback. Excludes salary/pay quotes and Charter
 * Section 4 (Mayor term), which must be verified against current primary sources.
 */
export function nycCharterFallbackUrl(node: NycCharterQuoteCheck): string | null {
  if (!NYC_AMLEGAL_PATTERN.test(node.sourceUrl)) return null;
  if (NYC_PAY_PATH_PATTERN.test(node.path) || /\$\s*\d/u.test(node.quote)) return null;
  if (
    (node.citation !== undefined &&
      node.citation !== null &&
      NYC_SECTION_4_PATTERN.test(node.citation)) ||
    /\bsection\s+4\b/iu.test(node.quote)
  ) {
    return null;
  }
  return NYC_CHARTER_PDF_URL;
}

/** Fetches the official City of New York Charter PDF copy as a fallback for challenged hosts. */
export async function fetchNycCharterFallback(
  ctx: RunContext,
  maxBytes: number,
): Promise<FetchResult> {
  try {
    return await ctx.fetcher.fetch({
      url: NYC_CHARTER_PDF_URL,
      class: 'crawl',
      method: 'GET',
      maxBytes,
      state: 'NY',
    });
  } catch (error) {
    if (!(error instanceof ForbiddenHostError)) {
      throw error;
    }
    return { kind: 'disallowed', reason: 'blocked_host' };
  }
}

// --- Missouri Blue Book Chapter 5 judicial circuit assignments ------------------------------

export const MO_BLUEBOOK_JUDICIAL_URL =
  'https://www.sos.mo.gov/cmsimages/bluebook/2025-2026/5_Judicial.pdf';

export type MoCircuitAssignment = {
  readonly circuit: number;
  readonly counties: readonly string[];
};

function normalizeMoCountyName(raw: string): string {
  const cleaned = raw
    .replace(/\.{2,}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (
    /^st\.?\s*louis\s*\(city\)|^st\.?\s*louis\s+city$|^city\s+of\s+st\.?\s*louis$/iu.test(cleaned)
  ) {
    return 'St. Louis City';
  }
  if (/^st\.?\s*louis(?:\s+county)?$/iu.test(cleaned)) {
    return 'St. Louis County';
  }
  return cleaned
    .replace(/^st\.?\s+/iu, 'St. ')
    .replace(/^ste\.?\s+/iu, 'Ste. ')
    .replace(/\s+county$/iu, '')
    .trim();
}

/**
 * Parses the Missouri Official Manual (Blue Book) Chapter 5 "Circuit courts by county" table
 * (115 county/city rows mapping to Missouri's 46 judicial circuits).
 */
export function parseMoBlueBookCircuits(text: string): readonly MoCircuitAssignment[] {
  const startMatch = /Circuit\s+courts?\s+by\s+county/iu.exec(text);
  const slice = startMatch === null ? text : text.slice(startMatch.index);

  const byCircuit = new Map<number, Set<string>>();
  // Matches either single-column ("Adair ........ 2") or multi-column lines separated by tabs or 2+ spaces.
  const pairRe =
    /([A-Z][A-Za-z.\s'()-]{1,32}?)\s*(?:\.{2,}|\t+|\s{2,}|\s+)(\d{1,2})(?=\s*(?:\t|\s{2,}|$))/gu;

  for (const rawLine of slice.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '' || /^county\b/iu.test(line) || /^circuit\s+courts?\b/iu.test(line)) continue;
    // Stop if the next major Blue Book section begins after collecting counties.
    if (
      byCircuit.size > 0 &&
      /^(?:Associate\s+circuit|Municipal\s+divisions|Judicial\s+circuits\s+map)/iu.test(line)
    ) {
      break;
    }

    for (const match of line.matchAll(pairRe)) {
      const rawName = match[1]?.trim() ?? '';
      const circuitNum = Number(match[2]);
      if (!Number.isInteger(circuitNum) || circuitNum < 1 || circuitNum > 46) continue;
      if (rawName === '' || /^(?:Circuit|County|Page|Total|Judicial)$/iu.test(rawName)) continue;

      const county = normalizeMoCountyName(rawName);
      if (county === '') continue;
      let set = byCircuit.get(circuitNum);
      if (set === undefined) {
        set = new Set<string>();
        byCircuit.set(circuitNum, set);
      }
      set.add(county);
    }
  }

  return [...byCircuit.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([circuit, set]) => ({
      circuit,
      counties: [...set].sort((a, b) => a.localeCompare(b)),
    }));
}
