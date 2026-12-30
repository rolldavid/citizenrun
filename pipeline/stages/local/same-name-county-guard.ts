// Same-name different-county guard for local government page matching and extraction.
//
// Many states have multiple municipalities or townships sharing an identical name in different
// counties (for example Clay Township, Fairview Township, Penn Township, and Redbank Township in
// Pennsylvania). Before accepting extracted member names for any such ambiguous body name, the
// page text must mention the target county OR the URL host must belong to a host already proven
// for that county or municipality.

export type SameNameCountyUnit = {
  readonly state: string;
  readonly name: string;
  readonly county: string;
  readonly kind?: string;
  readonly unitKey?: string;
};

export type SameNameCountyIndex = {
  /** Key: `${STATE}|${canonicalBodyName}` -> set of normalized county names in that state. */
  readonly countiesByStateAndBody: ReadonlyMap<string, ReadonlySet<string>>;
};

export type VerifySameNameCountyInput = {
  readonly state: string;
  readonly bodyName: string;
  readonly targetCounty: string;
  readonly pageUrl: string;
  readonly pageText: string;
  /** Multi-county lookup index built from state units. */
  readonly sameNameIndex?: SameNameCountyIndex;
  /** Alternative explicit list of counties in the state that share `bodyName`. */
  readonly countiesSharingName?: readonly string[];
  /** Override when the caller already knows `bodyName` occurs in multiple counties in `state`. */
  readonly isMultiCountyInState?: boolean;
  /** Hosts already proven to belong to the target county or target municipality. */
  readonly provenHosts?: ReadonlySet<string>;
  /** Optional normalized or raw list of all county names in the state for wrong-county detection. */
  readonly stateCounties?: ReadonlySet<string>;
};

export type SameNameCountyReason =
  | 'unique_in_state'
  | 'county_mentioned'
  | 'proven_host'
  | 'missing_county_proof'
  | 'conflicting_county';

export type SameNameCountyVerdict = {
  readonly accepted: boolean;
  readonly ambiguousInState: boolean;
  readonly reason: SameNameCountyReason;
  readonly countyMentioned: boolean;
  readonly hostProven: boolean;
  readonly conflictingCounties: readonly string[];
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[.'’]/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/** Normalizes a county label (`County of Butler`, `Butler County`, `Butler Co.`) to `butler`. */
export function normalizeCountyToken(raw: string): string {
  const norm = normalizeText(raw);
  if (norm === '') return '';
  return norm
    .replace(/^(?:city and )?county of\s+/u, '')
    .replace(/^(?:parish|borough) of\s+/u, '')
    .replace(/\s+(?:counties|county|parish|borough|co)$/u, '')
    .trim();
}

/** Canonicalizes a local body name for same-state multi-county collision detection. */
export function canonicalBodyNameForGuard(raw: string): string {
  const norm = normalizeText(raw)
    .replace(/^the\s+/u, '')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bmount\b/gu, 'mt')
    .replace(/\bfort\b/gu, 'ft')
    .replace(/\btwp\b/gu, 'township')
    .replace(/\bboro\b/gu, 'borough')
    .replace(/\b(?:vlg|vil)\b/gu, 'village')
    .replace(/^(township|city|town|borough|village)\s+of\s+(.+)$/u, '$2 $1')
    .replace(
      /\s+(?:board of supervisors|board of trustees|township supervisors|borough council|city council|town council|governing body)$/u,
      '',
    )
    .trim();
  return norm;
}

function stateBodyKey(state: string, bodyName: string): string {
  return `${state.trim().toUpperCase()}|${canonicalBodyNameForGuard(bodyName)}`;
}

/** Builds an in-memory index mapping `(state, bodyName)` to every county where that name occurs. */
export function buildSameNameCountyIndex(
  units: readonly SameNameCountyUnit[],
): SameNameCountyIndex {
  const map = new Map<string, Set<string>>();
  for (const unit of units) {
    const county = normalizeCountyToken(unit.county);
    const body = canonicalBodyNameForGuard(unit.name);
    const state = unit.state.trim().toUpperCase();
    if (state === '' || body === '' || county === '') continue;
    const key = `${state}|${body}`;
    let set = map.get(key);
    if (set === undefined) {
      set = new Set<string>();
      map.set(key, set);
    }
    set.add(county);
  }
  return { countiesByStateAndBody: map };
}

/** Returns all normalized counties in `state` that contain a body matching `bodyName`. */
export function countiesForBodyName(
  index: SameNameCountyIndex,
  state: string,
  bodyName: string,
): readonly string[] {
  const set = index.countiesByStateAndBody.get(stateBodyKey(state, bodyName));
  return set === undefined ? [] : [...set].sort();
}

/** True when `bodyName` occurs in two or more distinct counties in `state`. */
export function isMultiCountyBodyName(
  index: SameNameCountyIndex,
  state: string,
  bodyName: string,
): boolean {
  const set = index.countiesByStateAndBody.get(stateBodyKey(state, bodyName));
  return set !== undefined && set.size >= 2;
}

function extractHost(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return '';
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\d?\./u, '');
  } catch {
    return (
      trimmed
        .toLowerCase()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//u, '')
        .split(/[/?#:\s]/u)[0]
        ?.replace(/^www\d?\./u, '') ?? ''
    );
  }
}

/**
 * True when `pageUrl`'s hostname matches or is a subdomain of one of the proven county or
 * municipality hosts.
 */
export function isProvenCountyOrMunicipalHost(
  pageUrl: string,
  provenHosts: ReadonlySet<string>,
): boolean {
  const host = extractHost(pageUrl);
  if (host === '' || provenHosts.size === 0) return false;
  for (const rawAllowed of provenHosts) {
    const allowed = extractHost(rawAllowed);
    if (allowed === '') continue;
    if (host === allowed || host.endsWith(`.${allowed}`)) return true;
  }
  return false;
}

/**
 * True when `normalizedText` explicitly names `countyToken` (e.g. `butler county`,
 * `county of butler`, `butler co`, or `butler, pa` / `butler pennsylvania`).
 */
function textMentionsCounty(normalizedText: string, countyToken: string, state: string): boolean {
  if (normalizedText === '' || countyToken === '') return false;
  const escaped = escapeRegExp(countyToken);
  const stateLower = state.trim().toLowerCase();
  const explicitPatterns = [
    new RegExp(`\\b${escaped}\\s+(?:county|co)\\b`, 'u'),
    new RegExp(`\\bcounty\\s+of\\s+${escaped}\\b`, 'u'),
    new RegExp(`\\b${escaped}\\s+county\\s+${escapeRegExp(stateLower)}\\b`, 'u'),
    new RegExp(`\\b${escaped}\\s+${escapeRegExp(stateLower)}\\b`, 'u'),
  ];
  return explicitPatterns.some((re) => re.test(normalizedText));
}

function findConflictingCounties(
  normalizedText: string,
  targetCounty: string,
  bodyNameNorm: string,
  candidateCounties: readonly string[],
): readonly string[] {
  const conflicts: string[] = [];
  for (const rawCounty of candidateCounties) {
    const county = normalizeCountyToken(rawCounty);
    if (county === '' || county === targetCounty) continue;
    // Do not flag a county word that is part of the body's own name (e.g., Mercer Township).
    if (new RegExp(`\\b${escapeRegExp(county)}\\b`, 'u').test(bodyNameNorm)) continue;
    const escaped = escapeRegExp(county);
    const mentioned =
      new RegExp(`\\b${escaped}\\s+(?:county|co)\\b`, 'u').test(normalizedText) ||
      new RegExp(`\\bcounty\\s+of\\s+${escaped}\\b`, 'u').test(normalizedText);
    if (mentioned) conflicts.push(county);
  }
  return [...new Set(conflicts)].sort();
}

/**
 * Verifies that a local government page belongs to the target county before extracted officeholder
 * names are accepted.
 *
 * When a body name occurs in multiple counties within its state (e.g., Clay Township, Fairview
 * Township, Penn Township, Redbank Township in PA), the page MUST either:
 * 1. Mention the target county in its page text (without contradicting via another county), OR
 * 2. Be hosted on a domain already proven to belong to the target county or target municipality.
 */
export function verifySameNameCountyPage(input: VerifySameNameCountyInput): SameNameCountyVerdict {
  const state = input.state.trim().toUpperCase();
  const targetCounty = normalizeCountyToken(input.targetCounty);
  const bodyNorm = canonicalBodyNameForGuard(input.bodyName);

  const peerCounties = new Set<string>();
  if (input.sameNameIndex !== undefined) {
    for (const c of countiesForBodyName(input.sameNameIndex, state, input.bodyName)) {
      peerCounties.add(c);
    }
  }
  for (const raw of input.countiesSharingName ?? []) {
    const c = normalizeCountyToken(raw);
    if (c !== '') peerCounties.add(c);
  }
  if (targetCounty !== '' && peerCounties.size > 0) {
    peerCounties.add(targetCounty);
  }

  const ambiguousInState = input.isMultiCountyInState === true || peerCounties.size >= 2;

  const normalizedText = normalizeText(input.pageText);
  const countyMentioned = textMentionsCounty(normalizedText, targetCounty, state);
  const hostProven =
    input.provenHosts !== undefined &&
    isProvenCountyOrMunicipalHost(input.pageUrl, input.provenHosts);

  const countiesToCheckForConflict = new Set<string>(peerCounties);
  for (const raw of input.stateCounties ?? []) {
    const c = normalizeCountyToken(raw);
    if (c !== '') countiesToCheckForConflict.add(c);
  }
  const conflictingCounties = findConflictingCounties(normalizedText, targetCounty, bodyNorm, [
    ...countiesToCheckForConflict,
  ]);

  // If the page explicitly names a competing county and never names the target county, reject.
  if (conflictingCounties.length > 0 && !countyMentioned) {
    return {
      accepted: false,
      ambiguousInState,
      reason: 'conflicting_county',
      countyMentioned,
      hostProven,
      conflictingCounties,
    };
  }

  if (!ambiguousInState) {
    return {
      accepted: true,
      ambiguousInState: false,
      reason: 'unique_in_state',
      countyMentioned,
      hostProven,
      conflictingCounties,
    };
  }

  if (countyMentioned) {
    return {
      accepted: true,
      ambiguousInState: true,
      reason: 'county_mentioned',
      countyMentioned: true,
      hostProven,
      conflictingCounties,
    };
  }

  if (hostProven) {
    return {
      accepted: true,
      ambiguousInState: true,
      reason: 'proven_host',
      countyMentioned: false,
      hostProven: true,
      conflictingCounties,
    };
  }

  return {
    accepted: false,
    ambiguousInState: true,
    reason: 'missing_county_proof',
    countyMentioned: false,
    hostProven: false,
    conflictingCounties,
  };
}
