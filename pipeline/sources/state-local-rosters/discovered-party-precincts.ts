// Zero-PII rotating-slice official party precinct roster and county party pamphlet loader/parser.
//
// Reads verified official `party_precinct` URLs from `data/discovered/exa-civic-lanes.json` and
// `bulk_party_pamphlet` URLs from `data/discovered/exa-vendor-mirrors-and-portals.json`, filters
// out forbidden, unofficial, excluded, and conditioned-vote hosts, deduplicates against curated
// party directories, and extracts strictly `(party, precinct, office, holderName)` while dropping
// residential addresses, phone numbers, emails, and PO boxes at parse time.
import { load as loadHtml } from 'cheerio';
import { StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { forbiddenPlatformOfUrl } from '../../crawl/registry-schema.ts';
import { extractPdfText, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import { loadSources } from '../../lib/data-files.ts';
import {
  canonicalDiscoveredUnitKey,
  isBlockedDiscoveredUnitKey,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  isUnofficialDiscoveredHost,
  loadDiscoveredCivicLanes,
  loadDiscoveredCivicLanesSync,
  loadDiscoveredMeetingPortals,
  loadDiscoveredMeetingPortalsSync,
  type AllDiscoveredRegistries,
} from '../../lib/exa-discovered.ts';
import type { RunContext } from '../../lib/runner.ts';
import { containsAnyPii, stripInlinePii } from '../audit-rosters/officer-page-extract.ts';
import {
  classifyPartyPrecinctContest,
  extractPrecinctCode,
  isPiiColumnName,
  normalizeMajorParty,
  stripContactPiiFromText,
  type PartyPrecinctParty,
} from '../state-results/party-precinct-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  rowCarriesContact,
  selectRotatingSlice,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const DISCOVERED_PARTY_PRECINCTS_KEY = 'discovered-party-precincts';
export const DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE = 15;

const HTML_MAX_BYTES = 5_000_000;
const PDF_MAX_BYTES = 12_000_000;

export type DiscoveredPartyPrecinctBucket = 'party_precinct' | 'bulk_party_pamphlet';

export type DiscoveredPartyPrecinctSource = {
  readonly state: StateCode;
  readonly bucket: DiscoveredPartyPrecinctBucket;
  readonly url: string;
  readonly host: string;
  readonly isPdf: boolean;
  readonly geoid?: string;
  readonly unitKey?: string;
  readonly name?: string;
};

export type DiscoveredPartyPrecinctRecord = {
  readonly state: StateCode;
  readonly county: string | null;
  readonly party: PartyPrecinctParty;
  readonly precinct: string;
  readonly office: string;
  readonly holderName: HolderName;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type DiscoveredPartyPrecinctExtractResult = {
  readonly records: readonly DiscoveredPartyPrecinctRecord[];
  readonly droppedContact: number;
  readonly skippedNonParty: number;
};

export type DiscoveredPartyPrecinctLoadOptions = {
  readonly state?: string;
  readonly baseDataDir?: string;
  readonly excludedHosts?: ReadonlySet<string>;
  readonly curatedUrls?: ReadonlySet<string>;
  readonly includePdfs?: boolean;
  readonly includeHtml?: boolean;
};

// Non-official third-party tracker/advocacy sites that may appear on `.us`/`.org` domains.
const UNOFFICIAL_PARTY_TRACKER_HOSTS: ReadonlySet<string> = new Set([
  'precinctstrategy.us',
  'ballotproject.org',
  'theballotbox.com',
  'votingonamerica.com',
  'progressivevotersguide.com',
  'powercoalition.org',
  'voterdecoder.org',
]);

// Conditioned-vote special district cues strictly excluded from party precinct ingestion.
const CONDITIONED_VOTE_DISTRICT_RE =
  /\b(?:landowner(?:s)?|taxpaying\s+electors?|irrigation\s+(?:district|lateral)|drainage\s+district|reclamation\s+district|levee\s+district|water\s+improvement\s+district|community\s+development\s+district|\bcdd\b|municipal\s+utility\s+district|\bmud\b|local\s+improvement\s+district|public\s+improvement\s+district|sanitary\s+and\s+improvement\s+district|special\s+taxing\s+district)\b/iu;

const NON_PARTY_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|village\s+(?:board|trustee)|borough\s+council|alderm[ae]n|selectboard|selectm[ae]n|board\s+of\s+supervisors|county\s+(?:commission(?:er)?|executive|clerk|treasurer|assessor|auditor|recorder|coroner|surveyor|attorney|council)|sheriff|constable|district\s+attorney|prosecuting\s+attorney|school\s+(?:board|director|trustee|committee)|board\s+of\s+education|fire\s+district|water\s+district|hospital\s+district|library\s+board|park\s+district|judge\s+of\s+elections?|inspector\s+of\s+elections?|supreme\s+court|circuit\s+court|district\s+judge|municipal\s+judge|magistrate|justice\s+of\s+the\s+peace|governor|secretary\s+of\s+state|attorney\s+general|state\s+senat(?:or|e)|state\s+representative|u\.?s\.?\s+senat(?:or|e)|u\.?s\.?\s+representative|president\s+of\s+the\s+united\s+states|proposition|ballot\s+(?:measure|question)|referendum|constitutional\s+amendment|bond\s+issue|tax\s+levy)\b/iu;

const PARTY_OFFICE_TITLE_RE =
  /\b(?:precinct\s+chair(?:person|man|woman)?|precinct\s+committee\s+officer|\bpco\b|precinct\s+committee\s*(?:man|woman|men|women|person|member)s?|county\s+central\s+committee(?:\s+member)?|county\s+committee(?:\s*(?:man|woman|person|member))?|ward\s+committee(?:\s*(?:man|woman|person|member))?|town\s+committee(?:\s*(?:man|woman|person|member))?|committee\s*(?:man|woman|person|member)s?)\b/iu;

const ROLE_PREFIX_STRIP_RE =
  /^(?:precinct\s+chair(?:person|man|woman)?|precinct\s+committee\s+officer|pco|precinct\s+committee\s*(?:man|woman|person|member)|county\s+central\s+committee(?:\s+member)?|county\s+committee(?:\s*(?:man|woman|person|member))?|ward\s+committee(?:\s*(?:man|woman|person|member))?|town\s+committee(?:\s*(?:man|woman|person|member))?|committee\s*(?:man|woman|person|member))\s*[-–—:]\s*/iu;

const NAME_TRAILING_PARTY_RE =
  /\s*(?:\(\s*(?:dem|democratic|rep|republican|d|r)\s*\)|[-–—]\s*(?:dem|democratic|rep|republican|d|r))$/iu;

const PARTY_CURATED_SOURCE_HINT_RE =
  /\b(?:party|precinct|pco|central-committee|county-committee|town-committee|ward-committee|committeem|democrat|republican)\b/iu;

/** Canonical deduplication key for a URL (origin + trimmed path + query, no fragment). */
export function canonicalPartyUrlKey(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const protocol = 'https:';
    const host = parsed.hostname.toLowerCase();
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname;
    return `${protocol}//${host}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function isDisallowedPartyHost(host: string, excludedHosts: ReadonlySet<string>): boolean {
  const lower = host.trim().toLowerCase().replace(/\.+$/u, '');
  const bare = lower.replace(/^www\./u, '');
  if (lower === '' || !lower.includes('.')) return true;
  if (excludedHosts.has(lower) || excludedHosts.has(bare) || excludedHosts.has(`www.${bare}`)) {
    return true;
  }
  for (const tracker of UNOFFICIAL_PARTY_TRACKER_HOSTS) {
    if (lower === tracker || lower.endsWith(`.${tracker}`)) return true;
  }
  if (isUnofficialDiscoveredHost(lower)) return true;
  return isForbiddenDiscoveredHost(lower, { allowParty: true });
}

/**
 * Extracts curated party directory URLs from `data/sources.yaml` (or an injected source list) so
 * discovered party precinct URLs never duplicate an already-curated party directory.
 */
export function collectCuratedPartyDirectoryUrls(
  sources: readonly { readonly id: string; readonly name?: string; readonly url: string }[],
): ReadonlySet<string> {
  const urls = new Set<string>();
  for (const entry of sources) {
    const haystack = `${entry.id} ${entry.name ?? ''} ${entry.url}`;
    if (!PARTY_CURATED_SOURCE_HINT_RE.test(haystack)) continue;
    const key = canonicalPartyUrlKey(entry.url);
    if (key !== null) urls.add(key);
  }
  return urls;
}

let cachedCuratedPartyUrls: Promise<ReadonlySet<string>> | null = null;

/** Cached set of curated party directory URLs from `data/sources.yaml`. */
export function loadCuratedPartyDirectoryUrls(): Promise<ReadonlySet<string>> {
  cachedCuratedPartyUrls ??= loadSources()
    .then((sources) => collectCuratedPartyDirectoryUrls(sources))
    .catch(() => new Set<string>());
  return cachedCuratedPartyUrls;
}

/**
 * Extracts verified, non-forbidden official `party_precinct` and `bulk_party_pamphlet` URLs from
 * `exa-civic-lanes.json` and `exa-vendor-mirrors-and-portals.json`, deduplicated against each
 * other and against curated party directories.
 */
export function extractDiscoveredPartyPrecinctSources(
  registries: Pick<AllDiscoveredRegistries, 'civicLanes' | 'meetingPortals'>,
  opts: Omit<DiscoveredPartyPrecinctLoadOptions, 'baseDataDir'> = {},
): readonly DiscoveredPartyPrecinctSource[] {
  const targetState = opts.state?.trim().toUpperCase();
  const excludedHosts = opts.excludedHosts ?? new Set<string>();
  const includePdfs = opts.includePdfs ?? true;
  const includeHtml = opts.includeHtml ?? true;

  const curatedKeys = new Set<string>();
  for (const raw of opts.curatedUrls ?? []) {
    const key = canonicalPartyUrlKey(raw);
    if (key !== null) curatedKeys.add(key);
  }

  const seenUrls = new Set<string>();
  const out: DiscoveredPartyPrecinctSource[] = [];

  for (const row of registries.civicLanes) {
    if (row.bucket !== 'party_precinct') continue;
    if (targetState !== undefined && row.state !== targetState) continue;
    if (row.isPdf && !includePdfs) continue;
    if (!row.isPdf && !includeHtml) continue;
    if (!isOfficialDiscoveredEntry(row)) continue;
    if (isBlockedDiscoveredUnitKey(row)) continue;
    const lowerHost = row.host.toLowerCase();
    if (isDisallowedPartyHost(lowerHost, excludedHosts)) continue;
    if (forbiddenPlatformOfUrl(row.url) !== null) continue;
    if (CONDITIONED_VOTE_DISTRICT_RE.test(`${row.name ?? ''} ${row.url}`)) continue;

    const dedupKey = canonicalPartyUrlKey(row.url);
    if (dedupKey === null || curatedKeys.has(dedupKey) || seenUrls.has(dedupKey)) continue;
    seenUrls.add(dedupKey);

    const parsedState = StateCodeSchema.safeParse(row.state);
    if (!parsedState.success) continue;

    const unitKey = canonicalDiscoveredUnitKey(row);
    out.push({
      state: parsedState.data as StateCode,
      bucket: 'party_precinct',
      url: row.url,
      host: lowerHost,
      isPdf: row.isPdf,
      ...(row.geoid !== undefined ? { geoid: row.geoid } : {}),
      ...(unitKey !== null ? { unitKey } : {}),
      ...(row.name !== undefined ? { name: row.name } : {}),
    });
  }

  for (const row of registries.meetingPortals) {
    if (row.bucket !== 'bulk_party_pamphlet') continue;
    if (row.state === null || !row.crawlable) continue;
    if (targetState !== undefined && row.state !== targetState) continue;
    if (row.isPdf && !includePdfs) continue;
    if (!row.isPdf && !includeHtml) continue;
    if (!isOfficialDiscoveredEntry(row)) continue;
    const lowerHost = row.host.toLowerCase();
    if (isDisallowedPartyHost(lowerHost, excludedHosts)) continue;
    if (forbiddenPlatformOfUrl(row.url) !== null) continue;
    if (CONDITIONED_VOTE_DISTRICT_RE.test(row.url)) continue;

    const dedupKey = canonicalPartyUrlKey(row.url);
    if (dedupKey === null || curatedKeys.has(dedupKey) || seenUrls.has(dedupKey)) continue;
    seenUrls.add(dedupKey);

    const parsedState = StateCodeSchema.safeParse(row.state);
    if (!parsedState.success) continue;

    out.push({
      state: parsedState.data as StateCode,
      bucket: 'bulk_party_pamphlet',
      url: row.url,
      host: lowerHost,
      isPdf: row.isPdf,
    });
  }

  return out;
}

/** Synchronously loads official party precinct & pamphlet sources from committed registries. */
export function loadDiscoveredPartyPrecinctSourcesSync(
  opts: DiscoveredPartyPrecinctLoadOptions = {},
): readonly DiscoveredPartyPrecinctSource[] {
  return extractDiscoveredPartyPrecinctSources(
    {
      civicLanes: loadDiscoveredCivicLanesSync(opts.baseDataDir),
      meetingPortals: loadDiscoveredMeetingPortalsSync(opts.baseDataDir),
    },
    opts,
  );
}

/** Asynchronously loads official party precinct & pamphlet sources from committed registries. */
export async function loadDiscoveredPartyPrecinctSources(
  opts: DiscoveredPartyPrecinctLoadOptions = {},
): Promise<readonly DiscoveredPartyPrecinctSource[]> {
  const [civicLanes, meetingPortals] = await Promise.all([
    loadDiscoveredCivicLanes(opts.baseDataDir),
    loadDiscoveredMeetingPortals(opts.baseDataDir),
  ]);
  return extractDiscoveredPartyPrecinctSources({ civicLanes, meetingPortals }, opts);
}

/**
 * Deterministically selects tonight's bounded rotating slice of official party precinct URLs for
 * `state` (default `DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE = 15`).
 */
export function selectDiscoveredPartyPrecinctTargets(
  state: string,
  opts: {
    readonly today: string;
    readonly maxUrls?: number;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly curatedUrls?: ReadonlySet<string>;
    readonly baseDataDir?: string;
    readonly sources?: readonly DiscoveredPartyPrecinctSource[];
  },
): readonly DiscoveredPartyPrecinctSource[] {
  const upper = state.trim().toUpperCase();
  const maxUrls = opts.maxUrls ?? DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE;
  const all =
    opts.sources ??
    loadDiscoveredPartyPrecinctSourcesSync({
      state: upper,
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
      ...(opts.curatedUrls !== undefined ? { curatedUrls: opts.curatedUrls } : {}),
      ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
    });

  const sorted = all
    .filter((entry) => entry.state === upper)
    .sort((a, b) => {
      const aRank = a.bucket === 'party_precinct' ? 0 : 1;
      const bRank = b.bucket === 'party_precinct' ? 0 : 1;
      if (aRank !== bRank) return aRank - bRank;
      return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
    });

  return selectRotatingSlice(sorted, maxUrls, opts.today);
}

// ---------------------------------------------------------------------------------------------
// Zero-PII Party Precinct Parser (HTML & Text/PDF)

function cleanOfficeTitle(raw: string): string {
  const cleaned = words(raw).replace(/^[-–—:()[\]\s]+|[-–—:()[\]\s]+$/gu, '');
  if (cleaned === '') return 'Precinct Committee Member';
  if (/\bprecinct\s+chair/iu.test(cleaned)) return 'Precinct Chair';
  if (/\bprecinct\s+committee\s+officer\b|\bpco\b/iu.test(cleaned)) {
    return 'Precinct Committee Officer';
  }
  if (/\bcounty\s+central\s+committee\b/iu.test(cleaned)) return 'County Central Committee';
  if (/\bcounty\s+committee\b/iu.test(cleaned)) return 'County Committee';
  if (/\bward\s+committee\b/iu.test(cleaned)) return 'Ward Committee';
  if (/\btown\s+committee\b/iu.test(cleaned)) return 'Town Committee';
  if (/\bprecinct\s+committee\s*wom[ae]n\b/iu.test(cleaned)) return 'Precinct Committeewoman';
  if (/\bprecinct\s+committee\s*m[ae]n\b/iu.test(cleaned)) return 'Precinct Committeeman';
  if (/\bcommittee\s*person\b/iu.test(cleaned)) return 'Committee Person';
  return cleaned.slice(0, 120);
}

function stripAllContactPii(raw: string): { readonly text: string; readonly stripped: number } {
  const first = stripContactPiiFromText(raw);
  const second = stripInlinePii(first.text);
  const cleaned = words(second.cleaned)
    .replace(/\b(?:p\.?\s*o\.?\s*box|po\s+box)\s+[a-z0-9-]+/giu, ' ')
    .replace(/\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return {
    text: cleaned,
    stripped: first.strippedCount + second.stripped,
  };
}

function parseCleanPersonName(raw: string): {
  readonly holder: HolderName | null;
  readonly strippedPii: number;
} {
  const { text: piiStripped, stripped } = stripAllContactPii(raw);
  const withoutRole = words(
    piiStripped.replace(ROLE_PREFIX_STRIP_RE, '').replace(NAME_TRAILING_PARTY_RE, ''),
  );
  if (withoutRole === '' || looksPersonal(withoutRole) || containsAnyPii(withoutRole)) {
    return { holder: null, strippedPii: stripped };
  }
  // Support "Last, First" cleanly when unambiguous (two words separated by a single comma).
  let candidate = withoutRole;
  const lastFirst = /^([A-Z][a-zA-Z'’-]+),\s+([A-Z][a-zA-Z'’-]+(?:\s+[A-Z]\.?)?)$/u.exec(candidate);
  if (lastFirst?.[1] !== undefined && lastFirst[2] !== undefined) {
    candidate = `${lastFirst[2]} ${lastFirst[1]}`;
  }
  return { holder: holderName(candidate), strippedPii: stripped };
}

function inferCountyLabel(
  source: Pick<DiscoveredPartyPrecinctSource, 'name'>,
  fallbackText: string,
): string | null {
  if (source.name !== undefined && /\b(?:county|parish|borough)\b/iu.test(source.name)) {
    return words(source.name);
  }
  const match = /\b([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){0,2}\s+County)\b/u.exec(fallbackText);
  return match?.[1] !== undefined ? words(match[1]) : null;
}

function inferDocumentParty(text: string): PartyPrecinctParty | null {
  const headerSlice = text.slice(0, 600);
  const hasDem = /\b(?:democratic|democrats)\b/iu.test(headerSlice);
  const hasRep = /\b(?:republican|republicans|gop)\b/iu.test(headerSlice);
  if (hasDem && !hasRep) return 'DEM';
  if (hasRep && !hasDem) return 'REP';
  return null;
}

function makeSafeQuote(
  party: PartyPrecinctParty,
  precinct: string,
  office: string,
  holder: HolderName,
): string {
  const partyLabel = party === 'DEM' ? 'Democratic' : 'Republican';
  return `${partyLabel} | ${office} | Precinct ${precinct} | ${holder.full}`;
}

/**
 * Extracts strictly zero-PII `(party, precinct, office, holderName)` records from plain text
 * (including PDF text layers) of an official party precinct roster or pamphlet.
 */
export function parseDiscoveredPartyPrecinctText(input: {
  readonly text: string;
  readonly source: Pick<DiscoveredPartyPrecinctSource, 'state' | 'url' | 'name'>;
}): DiscoveredPartyPrecinctExtractResult {
  const county = inferCountyLabel(input.source, input.text);
  const defaultParty = inferDocumentParty(input.text);
  const records: DiscoveredPartyPrecinctRecord[] = [];
  const seen = new Set<string>();
  let droppedContact = 0;
  let skippedNonParty = 0;

  let activeParty: PartyPrecinctParty | null = defaultParty;
  let activeOffice: string | null = null;
  let activePrecinct: string | null = null;

  const lines = input.text
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line.length >= 3);

  for (const rawLine of lines) {
    if (CONDITIONED_VOTE_DISTRICT_RE.test(rawLine)) {
      skippedNonParty += 1;
      continue;
    }

    const { text: line, stripped } = stripAllContactPii(rawLine);
    if (stripped > 0) droppedContact += 1;
    if (line === '') continue;

    // Context headings (e.g., "Democratic Precinct Chairs", "Republican Precinct 104 Committee Officer")
    const classifiedHeading = classifyPartyPrecinctContest({
      contestName: line,
      defaultParty: activeParty,
    });
    if (classifiedHeading !== null) {
      activeParty = classifiedHeading.party;
      activePrecinct = classifiedHeading.precinctCode;
      activeOffice = cleanOfficeTitle(line);
      // Check if a holder name also appears on the same line after a separator (`:` or `|` or `—`).
      const inlineSep = /(?::|\||—|–|\s+-\s+)\s*([^:|—–]+)$/u.exec(line);
      if (inlineSep?.[1] !== undefined) {
        const { holder } = parseCleanPersonName(inlineSep[1]);
        if (holder !== null) {
          const dedupe = `${activeParty}|${activePrecinct.toLowerCase()}|${activeOffice.toLowerCase()}|${holder.full.toLowerCase()}`;
          if (!seen.has(dedupe)) {
            seen.add(dedupe);
            records.push({
              state: input.source.state,
              county,
              party: activeParty,
              precinct: activePrecinct,
              office: activeOffice,
              holderName: holder,
              sourceUrl: input.source.url,
              quote: makeSafeQuote(activeParty, activePrecinct, activeOffice, holder),
            });
          }
        }
      }
      continue;
    }

    if (NON_PARTY_OFFICE_RE.test(line)) {
      activeOffice = null;
      activePrecinct = null;
      skippedNonParty += 1;
      continue;
    }

    // Section heading updating party and/or office without a precinct code yet.
    const lineParty = normalizeMajorParty(line);
    if (PARTY_OFFICE_TITLE_RE.test(line) && !/\|/u.test(line)) {
      if (lineParty !== null) activeParty = lineParty;
      activeOffice = cleanOfficeTitle(line);
      const pctFromHeading = extractPrecinctCode(line);
      if (pctFromHeading !== null) activePrecinct = pctFromHeading;
      // Check for inline "Precinct 102 - Democratic Precinct Chair: Jane Doe"
      const afterColon = /:\s*(.+)$/u.exec(line);
      if (afterColon?.[1] !== undefined && activeParty !== null && activePrecinct !== null) {
        const { holder } = parseCleanPersonName(afterColon[1]);
        if (holder !== null) {
          const dedupe = `${activeParty}|${activePrecinct.toLowerCase()}|${activeOffice.toLowerCase()}|${holder.full.toLowerCase()}`;
          if (!seen.has(dedupe)) {
            seen.add(dedupe);
            records.push({
              state: input.source.state,
              county,
              party: activeParty,
              precinct: activePrecinct,
              office: activeOffice,
              holderName: holder,
              sourceUrl: input.source.url,
              quote: makeSafeQuote(activeParty, activePrecinct, activeOffice, holder),
            });
          }
        }
      }
      continue;
    }

    // Structured line formats:
    //   "Precinct 12 | Democratic | Precinct Chair | Avery Vance"
    //   "Precinct 12: Avery Vance (DEM)"
    //   "Ward 4 Precinct 2 - Jordan Mercer - Republican Committee Person"
    const parts = line
      .split(/\s*[|;\t]\s*/u)
      .map((p) => words(p))
      .filter(Boolean);
    if (parts.length >= 2) {
      let rowParty = activeParty;
      let rowPrecinct = activePrecinct;
      let rowOffice = activeOffice;
      let rowHolder: HolderName | null = null;

      for (const part of parts) {
        if (NON_PARTY_OFFICE_RE.test(part)) {
          rowHolder = null;
          skippedNonParty += 1;
          break;
        }
        const p = normalizeMajorParty(part);
        if (p !== null && part.length <= 24) {
          rowParty = p;
          continue;
        }
        if (PARTY_OFFICE_TITLE_RE.test(part)) {
          rowOffice = cleanOfficeTitle(part);
          if (p !== null) rowParty = p;
          const pct = extractPrecinctCode(part);
          if (pct !== null) rowPrecinct = pct;
          continue;
        }
        const pct = extractPrecinctCode(part);
        if (pct !== null && /\b(?:precinct|pct\.?|ward|district|dist\.?)\b/iu.test(part)) {
          rowPrecinct = pct;
          continue;
        }
        if (rowHolder === null) {
          const parsed = parseCleanPersonName(part);
          if (parsed.holder !== null) {
            rowHolder = parsed.holder;
            if (p !== null && rowParty === null) rowParty = p;
          }
        }
      }

      if (rowParty !== null && rowPrecinct !== null && rowOffice !== null && rowHolder !== null) {
        const dedupe = `${rowParty}|${rowPrecinct.toLowerCase()}|${rowOffice.toLowerCase()}|${rowHolder.full.toLowerCase()}`;
        if (!seen.has(dedupe)) {
          seen.add(dedupe);
          records.push({
            state: input.source.state,
            county,
            party: rowParty,
            precinct: rowPrecinct,
            office: rowOffice,
            holderName: rowHolder,
            sourceUrl: input.source.url,
            quote: makeSafeQuote(rowParty, rowPrecinct, rowOffice, rowHolder),
          });
        }
      }
      continue;
    }

    // Inline "Precinct 104: Avery Vance" or "Ward 2 Precinct 5 - Jordan Mercer" under an active heading
    const pctLine =
      /^((?:ward\s+[0-9A-Za-z-]+\s*,?\s*)?(?:precinct|pct\.?)\s*#?\s*[0-9A-Za-z][0-9A-Za-z.-]{0,20})\s*(?:[-–—:]|\s{2,})\s*(.+)$/iu.exec(
        line,
      );
    if (pctLine?.[1] !== undefined && pctLine[2] !== undefined) {
      const precinct = extractPrecinctCode(pctLine[1]);
      const inlineParty = normalizeMajorParty(pctLine[2]) ?? activeParty;
      const office = PARTY_OFFICE_TITLE_RE.test(pctLine[2])
        ? cleanOfficeTitle(pctLine[2])
        : activeOffice;
      const { holder } = parseCleanPersonName(pctLine[2]);
      if (precinct !== null && inlineParty !== null && office !== null && holder !== null) {
        const dedupe = `${inlineParty}|${precinct.toLowerCase()}|${office.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (!seen.has(dedupe)) {
          seen.add(dedupe);
          records.push({
            state: input.source.state,
            county,
            party: inlineParty,
            precinct,
            office,
            holderName: holder,
            sourceUrl: input.source.url,
            quote: makeSafeQuote(inlineParty, precinct, office, holder),
          });
        }
      }
      continue;
    }

    // Bare holder line directly underneath an explicit classified party-precinct heading.
    if (activeParty !== null && activePrecinct !== null && activeOffice !== null) {
      const { holder } = parseCleanPersonName(line);
      if (holder !== null) {
        const dedupe = `${activeParty}|${activePrecinct.toLowerCase()}|${activeOffice.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (!seen.has(dedupe)) {
          seen.add(dedupe);
          records.push({
            state: input.source.state,
            county,
            party: activeParty,
            precinct: activePrecinct,
            office: activeOffice,
            holderName: holder,
            sourceUrl: input.source.url,
            quote: makeSafeQuote(activeParty, activePrecinct, activeOffice, holder),
          });
        }
      }
    }
  }

  return { records, droppedContact, skippedNonParty };
}

/**
 * Extracts strictly zero-PII `(party, precinct, office, holderName)` records from an official
 * HTML party precinct page, dropping contact columns (email, phone, address, zip) at table parse
 * time and stripping inline PII from every remaining cell or text block.
 */
export function parseDiscoveredPartyPrecinctHtml(input: {
  readonly html: string;
  readonly source: Pick<DiscoveredPartyPrecinctSource, 'state' | 'url' | 'name'>;
}): DiscoveredPartyPrecinctExtractResult {
  const $ = loadHtml(input.html);
  $('script, style, noscript, nav, footer').remove();

  const pageTitleText = words(`${$('title').text()} ${$('h1, h2').first().text()}`);
  const county = inferCountyLabel(input.source, pageTitleText);
  const pageParty = inferDocumentParty(pageTitleText);
  const pageOffice = PARTY_OFFICE_TITLE_RE.test(pageTitleText)
    ? cleanOfficeTitle(pageTitleText)
    : null;

  const records: DiscoveredPartyPrecinctRecord[] = [];
  const seen = new Set<string>();
  let droppedContact = 0;
  let skippedNonParty = 0;

  $('table').each((_ti, table) => {
    const headerRow = $(table).find('tr').first();
    const headers = headerRow
      .find('th, td')
      .map((_i, el) => words($(el).text()))
      .get();
    if (headers.length < 2) return;

    const piiColumns = new Set<number>();
    let partyCol = -1;
    let precinctCol = -1;
    let officeCol = -1;
    let nameCol = -1;

    for (let i = 0; i < headers.length; i += 1) {
      const h = headers[i] ?? '';
      if (isPiiColumnName(h)) {
        piiColumns.add(i);
        continue;
      }
      if (/^party$/iu.test(h)) partyCol = i;
      else if (/\b(?:precinct|pct\.?|ward|district)\b/iu.test(h)) precinctCol = i;
      else if (/\b(?:office|position|title|role|committee)\b/iu.test(h)) officeCol = i;
      else if (
        /\b(?:name|chair|officer|member|holder|candidate|winner|committeeperson)\b/iu.test(h)
      )
        nameCol = i;
    }

    if (precinctCol === -1 || nameCol === -1) return;

    $(table)
      .find('tr')
      .slice(1)
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_ci, el) => words($(el).text()))
          .get();
        if (cells.length === 0) return;

        for (const piiIdx of piiColumns) {
          if ((cells[piiIdx] ?? '') !== '') droppedContact += 1;
        }

        const rawOffice = officeCol >= 0 ? (cells[officeCol] ?? '') : (pageOffice ?? '');
        const rawPrecinct = cells[precinctCol] ?? '';
        const rawParty = partyCol >= 0 ? (cells[partyCol] ?? '') : '';
        const rawName = cells[nameCol] ?? '';

        if (
          CONDITIONED_VOTE_DISTRICT_RE.test(`${rawOffice} ${rawPrecinct}`) ||
          NON_PARTY_OFFICE_RE.test(rawOffice)
        ) {
          skippedNonParty += 1;
          return;
        }

        const hasPartySignal =
          PARTY_OFFICE_TITLE_RE.test(rawOffice) ||
          PARTY_OFFICE_TITLE_RE.test(pageTitleText) ||
          /\b(?:precinct\s+chair|pco|committee)\b/iu.test(headers.join(' '));
        if (!hasPartySignal) {
          skippedNonParty += 1;
          return;
        }

        const party =
          normalizeMajorParty(rawParty) ??
          normalizeMajorParty(rawOffice) ??
          normalizeMajorParty(rawName) ??
          pageParty;
        const precinct =
          extractPrecinctCode(rawPrecinct, rawPrecinct) ?? extractPrecinctCode(rawOffice);
        const office = cleanOfficeTitle(rawOffice !== '' ? rawOffice : 'Precinct Committee Member');
        const parsedName = parseCleanPersonName(rawName);
        if (parsedName.strippedPii > 0) droppedContact += 1;

        if (party === null || precinct === null || parsedName.holder === null) return;
        const dedupe = `${party}|${precinct.toLowerCase()}|${office.toLowerCase()}|${parsedName.holder.full.toLowerCase()}`;
        if (seen.has(dedupe)) return;
        seen.add(dedupe);

        records.push({
          state: input.source.state,
          county,
          party,
          precinct,
          office,
          holderName: parsedName.holder,
          sourceUrl: input.source.url,
          quote: makeSafeQuote(party, precinct, office, parsedName.holder),
        });
      });
  });

  if (records.length > 0) {
    return { records, droppedContact, skippedNonParty };
  }

  // Fallback to text extraction for list/paragraph-based HTML layouts.
  const blockLines: string[] = [];
  $('h1, h2, h3, h4, p, li, tr').each((_i, el) => {
    const line = words($(el).text());
    if (line !== '') blockLines.push(line);
  });
  return parseDiscoveredPartyPrecinctText({
    text: blockLines.join('\n'),
    source: input.source,
  });
}

/** Extracts strictly zero-PII party precinct records from a text-layer PDF byte buffer. */
export async function parseDiscoveredPartyPrecinctPdfBytes(input: {
  readonly bytes: Uint8Array;
  readonly source: Pick<DiscoveredPartyPrecinctSource, 'state' | 'url' | 'name'>;
}): Promise<DiscoveredPartyPrecinctExtractResult> {
  try {
    const pdf = await extractPdfText(input.bytes);
    if (!pdf.hasTextLayer) {
      return { records: [], droppedContact: 0, skippedNonParty: 0 };
    }
    return parseDiscoveredPartyPrecinctText({
      text: pdf.text,
      source: input.source,
    });
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return { records: [], droppedContact: 0, skippedNonParty: 0 };
    }
    throw error;
  }
}

/** Converts zero-PII `DiscoveredPartyPrecinctRecord`s into sanitized `DirectoryRow`s. */
export function discoveredPartyPrecinctRecordsToDirectoryRows(
  records: readonly DiscoveredPartyPrecinctRecord[],
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const rawRows: DirectoryRow[] = [];
  for (const rec of records) {
    const partyLabel = rec.party === 'DEM' ? 'Democratic' : 'Republican';
    const unitName =
      rec.county !== null
        ? `${rec.county} ${partyLabel} Party`
        : `${rec.state} ${partyLabel} Party`;
    const row = directoryRow({
      directory: DISCOVERED_PARTY_PRECINCTS_KEY,
      unit: {
        state: rec.state,
        name: unitName,
        kind: rec.county !== null ? 'county' : null,
        county: rec.county,
      },
      officeTitle: `${rec.office}, Precinct ${rec.precinct}`,
      bodyName: `${partyLabel} Party Precinct Committee`,
      seat: `Precinct ${rec.precinct}`,
      holder: rec.holderName,
      party: partyLabel,
      selection: 'elected',
      partial: true,
      requiresSecondProof: true,
      sourceUrl: rec.sourceUrl,
      quote: rec.quote,
      readOn,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact };
}

export type PartyPrecinctMergeRow = {
  readonly source_url: string;
};

/**
 * Merges a nightly rotating party-precinct slice onto previously retained rows by `source_url`,
 * replacing only rows from URLs visited tonight while preserving unvisited URLs across nights.
 */
export function mergeDiscoveredPartyPrecinctRows<T extends PartyPrecinctMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedUrls?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedUrls ?? []);
  for (const row of freshRows) {
    replaced.add(row.source_url);
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(row.source_url)) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

/**
 * Polite nightly rotating reader for official party precinct rosters & county party pamphlets.
 * Reads at most `DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE` (15) official URLs per state per
 * day, stops per host on robots disallow / 403 / 429, strips all contact PII at parse time, and
 * emits a `DirectoryRead` compatible with `s09-local.ts`.
 */
export async function readDiscoveredPartyPrecincts(
  ctx: RunContext,
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly curatedUrls?: ReadonlySet<string>;
    readonly sources?: readonly DiscoveredPartyPrecinctSource[];
    readonly baseDataDir?: string;
  } = {},
): Promise<DirectoryRead> {
  const curatedUrls = opts.curatedUrls ?? (await loadCuratedPartyDirectoryUrls());
  const targets = selectDiscoveredPartyPrecinctTargets(state, {
    today: ctx.today,
    ...(opts.maxUrls !== undefined ? { maxUrls: opts.maxUrls } : {}),
    ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
    curatedUrls,
    ...(opts.sources !== undefined ? { sources: opts.sources } : {}),
    ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
  });

  if (targets.length === 0) {
    return {
      kind: 'ok',
      directory: DISCOVERED_PARTY_PRECINCTS_KEY,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const allRecords: DiscoveredPartyPrecinctRecord[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const refusedHosts = new Set<string>();
  let documents = 0;
  let parserDroppedContact = 0;

  for (const target of targets) {
    if (refusedHosts.has(target.host)) continue;
    const fetched = await ctx.fetcher.fetch({
      url: target.url,
      class: 'crawl',
      method: 'GET',
      state: target.state,
      maxBytes: target.isPdf ? PDF_MAX_BYTES : HTML_MAX_BYTES,
    });
    if (fetched.kind === 'disallowed') {
      refusedHosts.add(target.host);
      refused.push(target.url);
      continue;
    }
    if (fetched.kind === 'error') {
      if (fetched.status === 403 || fetched.status === 429) {
        refusedHosts.add(target.host);
        refused.push(target.url);
      } else {
        failed.push(target.url);
      }
      continue;
    }
    if (fetched.kind !== 'ok') {
      failed.push(target.url);
      continue;
    }
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      failed.push(target.url);
      continue;
    }

    const media = (fetched.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    let extracted: DiscoveredPartyPrecinctExtractResult;
    if (target.isPdf || media === 'application/pdf') {
      documents += 1;
      extracted = await parseDiscoveredPartyPrecinctPdfBytes({ bytes, source: target });
    } else if (media === '' || media === 'text/html' || media === 'application/xhtml+xml') {
      documents += 1;
      extracted = parseDiscoveredPartyPrecinctHtml({
        html: new TextDecoder('utf-8').decode(bytes),
        source: target,
      });
    } else if (media === 'text/plain') {
      documents += 1;
      extracted = parseDiscoveredPartyPrecinctText({
        text: new TextDecoder('utf-8').decode(bytes),
        source: target,
      });
    } else {
      continue;
    }

    parserDroppedContact += extracted.droppedContact;
    for (const rec of extracted.records) {
      allRecords.push(rec);
    }
  }

  const converted = discoveredPartyPrecinctRecordsToDirectoryRows(allRecords, ctx.today);
  const totalDroppedContact = parserDroppedContact + converted.droppedContact;
  if (converted.rows.length === 0) {
    if (documents === 0 && refused.length > 0) {
      return {
        kind: 'refused',
        directory: DISCOVERED_PARTY_PRECINCTS_KEY,
        url: refused[0] ?? targets[0]?.url ?? '',
        status: null,
      };
    }
    return {
      kind: 'ok',
      directory: DISCOVERED_PARTY_PRECINCTS_KEY,
      rows: [],
      counts: countsOf([], documents, totalDroppedContact, 0),
      refused,
      failed,
      unreadLines: [],
    };
  }

  return {
    kind: 'ok',
    directory: DISCOVERED_PARTY_PRECINCTS_KEY,
    rows: converted.rows,
    counts: countsOf(converted.rows, documents, totalDroppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
