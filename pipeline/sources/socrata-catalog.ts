// The Socrata catalog search for governments' council and board vote sets (DATA-records-socrata-
// vote-sets): a few fixed searches of the Discovery API, read through the fetcher as `api` class
// with the payroll discovery's client, give the datasets whose columns hold a member, a vote and
// a date and whose domain is a government's. A candidate is only a proposal: a set is read only
// after its metadata and licence are verified and it is listed in
// data/records/socrata-vote-sets.yaml.
import type { RunContext } from '../lib/runner.ts';
import { LISTING_EDITION, readParsedListing } from './census-gus.ts';
import { DatasetFileMissingError } from './dataset.ts';
import { registrableLabel } from './legistar-discover.ts';
import { CATALOG_PAGE, searchCatalog } from './pay/socrata-catalog.ts';
import type { CatalogColumn, CatalogResult } from './pay/socrata-catalog.ts';
import { SOCRATA_SETS } from './socrata-votes.ts';

export const SOURCE_IDS = ['socrata-vote-catalog'] as const;

/** The searches, each read page by page (`only=datasets`, 100 a page). */
export const VOTE_SET_QUERIES = [
  'council votes',
  'roll call votes',
  'board votes',
  'voting record',
] as const;

/** Pages read at most for one search (2,000 results). */
export const VOTE_SET_MAX_PAGES = 20;

/** The column name patterns of a vote set's three roles, tested on the API field names. */
export const VOTE_SET_COLUMN_PATTERNS = Object.freeze({
  member: /member|council ?member|person|name/i,
  vote: /vote|ballot/i,
  date: /date/i,
});

/** Why a domain counts as a government's. */
export type GovernmentBasis = 'gov' | 'us' | 'census_website';

/** A dataset the search proposes as a council or board vote set. */
export type VoteSetCandidate = {
  readonly domain: string;
  readonly datasetId: string;
  readonly name: string;
  readonly attribution: string | null;
  readonly licence: string | null;
  readonly updatedAt: string | null;
  /** `https://<domain>/resource/<id>.json`, the set's SoQL endpoint. */
  readonly resourceUrl: string;
  /** Every API field name of the set, as the catalog lists them. */
  readonly fields: readonly string[];
  /** The field names that match each role's pattern. */
  readonly roles: {
    readonly member: readonly string[];
    readonly vote: readonly string[];
    readonly date: readonly string[];
  };
  readonly government: GovernmentBasis;
  /** The searches that returned the set, in VOTE_SET_QUERIES order. */
  readonly queries: readonly string[];
  /** True when socrata-votes.ts already reads the set (Austin, Dallas). */
  readonly listed: boolean;
};

/**
 * The field names matching each role, or null when no three distinct fields fill the three
 * roles (a `vote_date` alone is not both the vote and the date). Socrata's system fields, whose
 * names begin with `:`, are not read.
 */
export function voteSetRoles(columns: readonly CatalogColumn[]): VoteSetCandidate['roles'] | null {
  const fields = columns.map((column) => column.field).filter((field) => !field.startsWith(':'));
  const member = fields.filter((field) => VOTE_SET_COLUMN_PATTERNS.member.test(field));
  const vote = fields.filter((field) => VOTE_SET_COLUMN_PATTERNS.vote.test(field));
  const date = fields.filter((field) => VOTE_SET_COLUMN_PATTERNS.date.test(field));
  const filled = member.some((m) =>
    vote.some((v) => v !== m && date.some((d) => d !== m && d !== v)),
  );
  return filled ? { member, vote, date } : null;
}

/**
 * Why `domain` is a government's: it ends `.gov` or `.us`, or its registrable label is the label
 * of a government's web address in the Census listing; null otherwise.
 */
export function governmentBasis(
  domain: string,
  governmentLabels: ReadonlySet<string>,
): GovernmentBasis | null {
  const host = domain.toLowerCase();
  if (host.endsWith('.gov')) {
    return 'gov';
  }
  if (host.endsWith('.us')) {
    return 'us';
  }
  const label = registrableLabel(host);
  return label !== null && governmentLabels.has(label) ? 'census_website' : null;
}

/** The registrable labels of the web addresses of the listing's governments. */
export function governmentLabels(webAddresses: Iterable<string | null>): Set<string> {
  const labels = new Set<string>();
  for (const address of webAddresses) {
    const label = address === null ? null : registrableLabel(address);
    if (label !== null) {
      labels.add(label);
    }
  }
  return labels;
}

/** The labels of the Census listing's web addresses; null when the listing is not stored. */
async function listingLabels(ctx: RunContext): Promise<Set<string> | null> {
  const addresses: (string | null)[] = [];
  try {
    for await (const row of readParsedListing(ctx, LISTING_EDITION)) {
      addresses.push(row.web_address);
    }
  } catch (error) {
    if (error instanceof DatasetFileMissingError) {
      return null;
    }
    throw error;
  }
  return governmentLabels(addresses);
}

function resultKey(result: CatalogResult): string {
  return `${result.domain}/${result.datasetId}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const LISTED_RESOURCES: ReadonlySet<string> = new Set(
  Object.values(SOCRATA_SETS).map((set) => set.resourceUrl),
);

/**
 * The candidate of one catalog result, or null when its columns do not fill the three roles or
 * its domain is no government's.
 */
export function voteSetCandidate(
  result: CatalogResult,
  queries: readonly string[],
  labels: ReadonlySet<string>,
): VoteSetCandidate | null {
  const roles = voteSetRoles(result.columns);
  const government = governmentBasis(result.domain, labels);
  if (roles === null || government === null) {
    return null;
  }
  const resourceUrl = `https://${result.domain}/resource/${result.datasetId}.json`;
  return {
    domain: result.domain,
    datasetId: result.datasetId,
    name: result.name,
    attribution: result.attribution,
    licence: result.licence,
    updatedAt: result.updatedAt,
    resourceUrl,
    fields: result.columns.map((column) => column.field),
    roles,
    government,
    queries,
    listed: LISTED_RESOURCES.has(resourceUrl),
  };
}

/**
 * Searches the catalog with each of VOTE_SET_QUERIES, page by page until a page comes back empty
 * (at most VOTE_SET_MAX_PAGES a search), and returns the candidates: datasets whose columns hold a
 * member, a vote and a date and whose domain is a government's, each once, sorted by domain and
 * dataset id. The government labels default to the stored Census listing's web addresses; without
 * the listing only `.gov` and `.us` domains count. A refused or failed request throws
 * `CatalogError`.
 */
export async function searchVoteSets(
  ctx: RunContext,
  opts: { readonly governmentLabels?: ReadonlySet<string>; readonly maxPages?: number } = {},
): Promise<VoteSetCandidate[]> {
  let labels = opts.governmentLabels ?? null;
  if (labels === null) {
    labels = await listingLabels(ctx);
    if (labels === null) {
      ctx.log.warn('socrata_catalog.listing_missing', { edition: LISTING_EDITION });
      labels = new Set();
    }
  }
  const maxPages = opts.maxPages ?? VOTE_SET_MAX_PAGES;
  const found = new Map<string, { result: CatalogResult; queries: string[] }>();
  let requests = 0;
  let results = 0;
  for (const q of VOTE_SET_QUERIES) {
    for (let page = 0; page < maxPages; page += 1) {
      const answer = await searchCatalog(ctx, { q, offset: page * CATALOG_PAGE });
      requests += 1;
      if (answer.length === 0) {
        break;
      }
      results += answer.length;
      for (const result of answer) {
        const entry = found.get(resultKey(result));
        if (entry === undefined) {
          found.set(resultKey(result), { result, queries: [q] });
        } else if (!entry.queries.includes(q)) {
          entry.queries.push(q);
        }
      }
    }
  }
  const candidates: VoteSetCandidate[] = [];
  for (const { result, queries } of found.values()) {
    const candidate = voteSetCandidate(result, queries, labels);
    if (candidate !== null) {
      candidates.push(candidate);
    }
  }
  candidates.sort((a, b) => byteOrder(a.domain, b.domain) || byteOrder(a.datasetId, b.datasetId));
  ctx.log.info('socrata_catalog.searched', {
    requests,
    results,
    datasets: found.size,
    candidates: candidates.length,
  });
  return candidates;
}
