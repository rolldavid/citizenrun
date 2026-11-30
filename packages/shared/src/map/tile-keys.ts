// MAP-tiles-districts and MAP-tiles-offices: the tile property names the client reads, so the tile
// test can check that every one is present in a fixture tile (D-552).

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

/** The property names the client reads: plain names, and the families read as `<family>:<issue id>`. */
export const TILE_KEYS_READ: {
  readonly plain: readonly string[];
  readonly perIssue: readonly ('n' | TileMetricKey)[];
} = {
  plain: [
    'cluster',
    'count',
    'top_type',
    'expand_zoom',
    'district_id',
    'name',
    'n',
    'o',
    'e',
    'p',
    'd',
  ],
  perIssue: ['n', 'o', 'e', 'p', 'd'],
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
