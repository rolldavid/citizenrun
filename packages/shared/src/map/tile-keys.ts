// MAP-tiles-districts and MAP-tiles-offices: the property names the client reads of our own tiles, the
// names' tiles included, so the tile test can check that every one is present in a fixture tile (D-552).
import {
  MATCH_COUNT_PREFIX,
  MATCH_DAY_PREFIX,
  MATCH_LEVEL_PREFIX,
  MATCH_OPEN_PREFIX,
  MATCH_VOTE_PREFIX,
} from './match-keys.ts';

export type TileMetricKey = 'o' | 'e' | 'p' | 'd';

export const TILE_METRIC_KEYS: readonly TileMetricKey[] = ['o', 'e', 'p', 'd'];

const ISSUE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function checkedIssueId(issueId: string): string {
  if (!ISSUE_ID.test(issueId)) throw new RangeError('Not an issue id.');
  return issueId;
}

/** The per-issue metric property `<metric>:<issue id>`; RangeError for a string that is not an issue id. */
export function issueKey(metricKey: TileMetricKey, issueId: string): string {
  return `${metricKey}:${checkedIssueId(issueId)}`;
}

/** The per-issue office count property `n:<issue id>`; RangeError for a string that is not an issue id. */
export function countKey(issueId: string): string {
  return `n:${checkedIssueId(issueId)}`;
}

/**
 * The property names the client reads: plain names, the families read as `<family>:<issue id>`, and the
 * prefixes of the filter keys, whose names a tile version lists itself.
 */
export const TILE_KEYS_READ: {
  readonly plain: readonly string[];
  readonly perIssue: readonly ('n' | TileMetricKey)[];
  readonly filterPrefixes: readonly string[];
} = {
  plain: [
    'cluster',
    'count',
    'top_type',
    'expand_zoom',
    'district_id',
    'name',
    'n',
    'd',
    'kind',
    'level',
    'rank',
    'slug',
    'st',
    'title',
  ],
  perIssue: ['n', 'd'],
  filterPrefixes: [
    MATCH_COUNT_PREFIX,
    MATCH_LEVEL_PREFIX,
    MATCH_DAY_PREFIX,
    MATCH_OPEN_PREFIX,
    MATCH_VOTE_PREFIX,
  ],
};

/** Every concrete name the client may read for these issue ids: the plain names, then each family for each id; RangeError for a bad id. */
export function tileKeysReadFor(issueIds: readonly string[]): string[] {
  const names = [...TILE_KEYS_READ.plain];
  for (const family of TILE_KEYS_READ.perIssue) {
    for (const issueId of issueIds) {
      names.push(family === 'n' ? countKey(issueId) : issueKey(family, issueId));
    }
  }
  return names;
}
